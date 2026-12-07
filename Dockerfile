FROM node:20
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/cad && /opt/cad/bin/pip install --no-cache-dir -r /tmp/requirements.txt
ENV STEP_PYTHON=/opt/cad/bin/python
WORKDIR /app
COPY package.json /app
RUN npm install
COPY . /app
CMD ["node", "./bin/www"]
