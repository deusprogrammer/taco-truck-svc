import json
import sys

import cadquery as cq
import ezdxf
from cadquery.occ_impl.importers.dxf import DXF_CONVERTERS


def extrude_profile(filename, thickness):
    document = ezdxf.readfile(filename)
    entities = list(document.modelspace())
    if not entities or any(entity.dxftype() not in DXF_CONVERTERS for entity in entities):
        raise ValueError("Profiles must contain only manufacturing curves, not text or drilling guides.")
    edges = []
    for entity in entities:
        primitives = list(entity.virtual_entities()) if entity.dxftype() in {"POLYLINE", "LWPOLYLINE"} else [entity]
        if not primitives:
            raise ValueError("A manufacturing contour contains no edges.")
        for primitive in primitives:
            converter = DXF_CONVERTERS.get(primitive.dxftype())
            converted = list(converter(primitive)) if converter else []
            # CadQuery's pinned DXF converters can silently skip malformed entities.
            if not converted:
                raise ValueError("A manufacturing curve could not be converted. Check invalid or degenerate paths.")
            for edge in converted:
                bounds = edge.BoundingBox()
                if abs(bounds.zmin) > 1e-6 or abs(bounds.zmax) > 1e-6:
                    raise ValueError("Manufacturing contours must lie in the DXF XY plane.")
            edges.extend(converted)
    # Group all DXF drawing layers together so inner contours remain holes.
    wires = cq.Wire.combine(edges, tol=1e-6)
    if not wires or any(not wire.IsClosed() for wire in wires):
        raise ValueError("Every manufacturing contour must be closed. Remove open paths or drilling guides.")
    faces = [cq.Face.makeFromWires(wire) for wire in wires]
    if any(not face.isValid() or face.Area() <= 1e-8 for face in faces):
        raise ValueError("Manufacturing contours must enclose valid, nonzero areas.")
    outer_index = max(range(len(faces)), key=lambda index: faces[index].Area())
    outer = faces[outer_index]
    outer_wire = wires[outer_index]
    cutouts = []
    for index, face in enumerate(faces):
        if index == outer_index:
            continue
        if wires[index].distance(outer_wire) <= 1e-6 or face.cut(outer).Area() > 1e-7:
            raise ValueError("Keep cutouts fully inside the panel outline. Detached contours and cutouts touching the panel edge are not supported.")
        cutouts.append(wires[index])
    result = cq.Workplane("XY").newObject([outer_wire]).toPending().extrude(thickness).val()
    # Subtract each filled cutout so overlapping bottom clearances become one opening.
    for wire in cutouts:
        tool = cq.Workplane("XY").newObject([wire]).toPending().extrude(thickness).val()
        result = result.cut(tool)
    result = result.clean()
    if not result.isValid() or not result.Solids():
        raise ValueError("Layer cutouts did not produce valid panel material.")
    return result


def build_solid(top_file, bottom_file, top_thickness, bottom_thickness):
    if not all(0 < thickness <= 100 for thickness in (top_thickness, bottom_thickness)):
        raise ValueError("Layer thickness must be greater than 0 and at most 100 mm.")
    # DXF XY becomes XZ; rotating +90 degrees maps positive extrusion Z to negative Y.
    top = extrude_profile(top_file, -top_thickness).rotate((0, 0, 0), (1, 0, 0), 90)
    bottom = extrude_profile(bottom_file, bottom_thickness).rotate((0, 0, 0), (1, 0, 0), 90)
    combined = top.fuse(bottom).clean()
    bounds = combined.BoundingBox()
    # Looking down from +Y with +Z up reverses screen X; preserve the designer's handedness.
    combined = combined.mirror("YZ", ((bounds.xmin + bounds.xmax) / 2, 0, 0))
    if not combined.isValid() or len(combined.Solids()) != 1:
        raise ValueError("The layers do not fuse into one valid solid. Ensure both panels share a connected interface at Y=0.")
    bounds = combined.BoundingBox()
    if abs(bounds.ymin + bottom_thickness) > 1e-5 or abs(bounds.ymax - top_thickness) > 1e-5:
        raise ValueError("Unexpected extrusion bounds: the layers must meet at Y=0.")
    return combined


def main():
    top_file, bottom_file, output_file, top_thickness, bottom_thickness = sys.argv[1:]
    solid = build_solid(top_file, bottom_file, float(top_thickness), float(bottom_thickness))
    cq.exporters.export(solid, output_file, exportType="STEP")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"error": f"STEP export failed: {error}"}), file=sys.stderr)
        sys.exit(1)
