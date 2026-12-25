# Build from this folder: docker build -t current-density-api .
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MODEL_PATH=/model/model.onnx
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY __init__.py app.py inference.py server/

RUN useradd --system --no-create-home app
USER app
# The weights are not in the image: mount model.onnx read-only at /model.
VOLUME /model
EXPOSE 8000
CMD ["uvicorn", "server.app:app", "--host", "0.0.0.0", "--port", "8000"]
