import math
import sys
import tempfile
import unittest
from pathlib import Path

import cadquery as cq
import ezdxf

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "utils"))
from export_step import build_solid


class StepGeometryTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)

    def profile(self, name, radius=5, offset=0, rounded=False):
        document = ezdxf.new()
        model = document.modelspace()
        if rounded:
            for start, end in [((5, 0), (95, 0)), ((100, 5), (100, 55)),
                               ((95, 60), (5, 60)), ((0, 55), (0, 5))]:
                model.add_line(start, end)
            for center, start in [((95, 5), 270), ((95, 55), 0),
                                  ((5, 55), 90), ((5, 5), 180)]:
                model.add_arc(center, 5, start, start + 90)
        else:
            model.add_lwpolyline([(offset, 0), (offset + 100, 0),
                                 (offset + 100, 60), (offset, 60)], close=True)
        document.layers.new("holes")
        model.add_circle((offset + 50, 30), radius, dxfattribs={"layer": "holes"})
        path = Path(self.directory.name) / name
        document.saveas(path)
        return path

    def test_step_roundtrip_and_layer_sections(self):
        top = self.profile("top.dxf")
        bottom = self.profile("bottom.dxf", radius=8)
        solid = build_solid(top, bottom, 2, 4)
        output = Path(self.directory.name) / "panel.step"
        cq.exporters.export(solid, str(output))
        self.assertTrue(output.read_text().startswith("ISO-10303-21;"))
        imported = cq.importers.importStep(str(output)).val()
        self.assertTrue(imported.isValid())
        self.assertEqual(len(imported.Solids()), 1)
        self.assertAlmostEqual(imported.Volume(), (6000 - math.pi * 25) * 2 +
                               (6000 - math.pi * 64) * 4, places=4)
        bounds = imported.BoundingBox()
        self.assertAlmostEqual(bounds.ymin, -4, places=5)
        self.assertAlmostEqual(bounds.ymax, 2, places=5)
        self.assertAlmostEqual(bounds.xlen, 100, places=5)
        self.assertAlmostEqual(bounds.zlen, 60, places=5)
        for y, radius in [(1, 5), (-2, 8)]:
            section = cq.Workplane(cq.Plane(origin=(0, y, 0), xDir=(1, 0, 0),
                                           normal=(0, 1, 0))).newObject([imported]).section()
            self.assertAlmostEqual(sum(face.Area() for face in section.val().Faces()),
                                   6000 - math.pi * radius**2, places=4)

    def test_arcs_and_unequal_thickness(self):
        top = self.profile("top.dxf", rounded=True)
        solid = build_solid(top, top, 3, 7)
        self.assertTrue(solid.isValid())
        self.assertEqual(len(solid.Solids()), 1)
        area = 6000 - (100 - math.pi * 25) - math.pi * 25
        self.assertAlmostEqual(solid.Volume(), area * 10, places=4)

    def test_asymmetric_hole_orientation_from_positive_y(self):
        document = ezdxf.new()
        model = document.modelspace()
        model.add_lwpolyline([(10, 0), (110, 0), (110, -60), (10, -60)], close=True)
        model.add_circle((30, -20), 5)
        profile = Path(self.directory.name) / "asymmetric.dxf"
        document.saveas(profile)
        output = Path(self.directory.name) / "asymmetric.step"
        cq.exporters.export(build_solid(profile, profile, 2, 4), str(output))
        solid = cq.importers.importStep(str(output)).val()
        self.assertTrue(solid.isValid())
        self.assertEqual(len(solid.Solids()), 1)
        bounds = solid.BoundingBox()
        self.assertAlmostEqual(bounds.xmin, 10, places=5)
        self.assertAlmostEqual(bounds.xmax, 110, places=5)
        self.assertAlmostEqual(bounds.ymin, -4, places=5)
        self.assertAlmostEqual(bounds.ymax, 2, places=5)
        for y in [1, -2]:
            self.assertFalse(solid.isInside((90, y, -20)))
            self.assertTrue(solid.isInside((30, y, -20)))
            self.assertTrue(solid.isInside((90, y, -40)))

    def test_rejects_open_unsupported_degenerate_and_disconnected_profiles(self):
        good = self.profile("good.dxf")
        for kind in ["open", "text", "degenerate", "detached", "boundary"]:
            with self.subTest(kind=kind):
                document = ezdxf.readfile(good)
                model = document.modelspace()
                if kind == "open":
                    model.add_line((10, 10), (20, 10))
                elif kind == "text":
                    model.add_text("guide")
                elif kind == "degenerate":
                    model.add_line((10, 10), (10, 10))
                elif kind == "detached":
                    model.add_circle((200, 30), 5)
                elif kind == "boundary":
                    model.add_circle((10, -10), 15)
                bad = Path(self.directory.name) / f"{kind}.dxf"
                document.saveas(bad)
                with self.assertRaises((ValueError, RuntimeError)):
                    build_solid(bad, good, 3, 3)
        with self.assertRaises(ValueError):
            build_solid(good, self.profile("shifted.dxf", offset=200), 3, 3)
        for thickness in [0, -1, 101, float("nan"), float("inf")]:
            with self.assertRaises(ValueError):
                build_solid(good, good, thickness, 3)

    def test_overlapping_and_tangent_cutouts_are_subtracted_as_union(self):
        for distance in [5, 10]:
            with self.subTest(distance=distance):
                top = self.profile("top.dxf")
                document = ezdxf.readfile(top)
                document.modelspace().add_circle((50 + distance, 30), 5)
                bottom = Path(self.directory.name) / "bottom.dxf"
                document.saveas(bottom)
                solid = build_solid(top, bottom, 2, 4)
                overlap = (50 * math.acos(distance / 10) -
                           distance / 2 * math.sqrt(100 - distance**2))
                expected = ((6000 - math.pi * 25) * 2 +
                            (6000 - 2 * math.pi * 25 + overlap) * 4)
                output = Path(self.directory.name) / "overlap.step"
                cq.exporters.export(solid, str(output))
                imported = cq.importers.importStep(str(output)).val()
                self.assertTrue(imported.isValid())
                self.assertEqual(len(imported.Solids()), 1)
                self.assertAlmostEqual(imported.Volume(), expected, places=4)

    def test_sega_24mm_bottom_clearance_regression(self):
        circles = [(97.5, -87, 12), (77.5, -45, 2), (117.5, -45, 2),
                   (117.5, -129, 2), (77.5, -129, 2),
                   (206.5, -74.5, 12), (231.5, -60.5, 12),
                   (260.5, -60.5, 12), (288.5, -67.5, 12),
                   (206.5, -103.5, 12), (231.5, -89.5, 12),
                   (260.5, -89.5, 12), (288.5, -96.5, 12),
                   (15, -15, 3), (175, -6, 3), (335, -15, 3),
                   (15, -179, 3), (175, -188, 3), (335, -179, 3),
                   (189, -131, 12)]
        files = []
        for layer in ["top", "bottom"]:
            document = ezdxf.new()
            model = document.modelspace()
            model.add_lwpolyline([(0, 0), (350, 0), (350, -194), (0, -194)], close=True)
            for x, y, radius in circles:
                model.add_circle((x, y), radius + (5 if layer == "bottom" and radius == 12 else 0))
            path = Path(self.directory.name) / f"{layer}.dxf"
            document.saveas(path)
            files.append(path)
        solid = build_solid(*files, 3, 3)
        with self.assertRaisesRegex(ValueError, "one valid solid"):
            build_solid(files[1], files[1], 3, 3)
        output = Path(self.directory.name) / "sega.step"
        cq.exporters.export(solid, str(output))
        imported = cq.importers.importStep(str(output)).val()
        self.assertTrue(imported.isValid())
        self.assertEqual(len(imported.Solids()), 1)
        self.assertAlmostEqual(imported.BoundingBox().ymin, -3, places=5)
        self.assertAlmostEqual(imported.BoundingBox().ymax, 3, places=5)
        # Independent union of cylindrical tools verifies that no overlapping area is filled.
        for y, enlargement in [(1, 0), (-1, 5)]:
            tools = [cq.Workplane("XY").center(x, z).circle(
                radius + (enlargement if radius == 12 else 0)).extrude(1).val()
                for x, z, radius in circles]
            union = tools[0].fuse(*tools[1:])
            expected_area = 350 * 194 - union.Volume()
            section = cq.Workplane(cq.Plane(origin=(0, y, 0), xDir=(1, 0, 0),
                                           normal=(0, 1, 0))).newObject([imported]).section()
            self.assertAlmostEqual(sum(face.Area() for face in section.val().Faces()),
                                   expected_area, places=4)


if __name__ == "__main__":
    unittest.main()
