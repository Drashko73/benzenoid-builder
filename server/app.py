"""HTTP API: POST an .xyz, get the predicted current density back as a .vtk."""

import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import PlainTextResponse

from .inference import run

MAX_BODY = 64 * 1024
# ponytail: one inference at a time keeps memory bounded; add rate limiting at the proxy if abused.
_inference_lock = threading.Semaphore(1)


@asynccontextmanager
async def lifespan(app):
    # Tests install a fake session before startup; only load the real model when none is set.
    if getattr(app.state, 'session', None) is None:
        import onnxruntime

        app.state.session = onnxruntime.InferenceSession(
            os.environ.get('MODEL_PATH', '/model/model.onnx'),
            providers=['CPUExecutionProvider'],
        )
    yield


app = FastAPI(title='Current density prediction', lifespan=lifespan)
app.add_middleware(GZipMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        o.strip()
        for o in os.environ.get('ALLOWED_ORIGINS', 'http://localhost:5173').split(',')
        if o.strip()
    ],
    allow_methods=['GET', 'POST'],
    allow_headers=['Content-Type'],
)


@app.get('/health')
def health():
    return {'status': 'ok'}


@app.post('/predict', response_class=PlainTextResponse)
async def predict(request: Request):
    body = b''
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY:
            raise HTTPException(413, f'The .xyz must be at most {MAX_BODY // 1024} KB.')
    try:
        text = body.decode('utf-8')
    except UnicodeDecodeError:
        raise HTTPException(422, 'The .xyz must be UTF-8 text.') from None

    def infer():
        with _inference_lock:
            return run(request.app.state.session, text)

    try:
        vtk = await run_in_threadpool(infer)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    return PlainTextResponse(
        vtk, headers={'Content-Disposition': 'attachment; filename=prediction.vtk'}
    )
