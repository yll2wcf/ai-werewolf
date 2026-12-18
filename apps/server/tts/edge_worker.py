#!/usr/bin/env python3
import asyncio
import json
import random
import sys

import aiohttp
import edge_tts
import edge_tts.communicate
from edge_tts.constants import TRUSTED_CLIENT_TOKEN

FALLBACK_URL = (
    'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1'
    f'?Ocp-Apim-Subscription-Key={TRUSTED_CLIENT_TOKEN}'
)


def respond(request_id, ok, size=0, words=None, error=None):
    response = {'id': request_id, 'ok': ok, 'bytes': size, 'words': words or []}
    if error:
        response['error'] = error
    print(json.dumps(response, ensure_ascii=False), flush=True)


async def synthesize(request):
    size = 0
    words = []
    comm = edge_tts.Communicate(
        request['text'], request['voice'], rate=request['rate'],
        pitch=request['pitch'], boundary='WordBoundary',
        connect_timeout=8, receive_timeout=12,
    )
    with open(request['out'], 'wb') as target:
        async for item in comm.stream():
            if item['type'] == 'audio':
                size += target.write(item['data'])
            elif item['type'] == 'WordBoundary':
                words.append({
                    'offsetMs': item['offset'] / 10000,
                    'durationMs': item['duration'] / 10000,
                    'text': item['text'],
                })
    if not size:
        raise RuntimeError('合成结果没有音频')
    return size, words


async def handle(request, semaphore):
    async with semaphore:
        retries = 0
        while True:
            endpoint = edge_tts.communicate.WSS_URL
            try:
                size, words = await asyncio.wait_for(synthesize(request), timeout=18)
                respond(request['id'], True, size, words)
                return
            except aiohttp.WSServerHandshakeError as error:
                if error.status != 429 and endpoint != FALLBACK_URL:
                    edge_tts.communicate.WSS_URL = FALLBACK_URL
                    continue
                retry = error.status == 429 or error.status >= 500
                message = f'语音握手失败（HTTP {error.status}）'
            except (asyncio.TimeoutError, aiohttp.ClientConnectionError):
                message = '连接语音服务超时或中断'
                retry = True
            except Exception as error:
                message = f'语音合成失败（{type(error).__name__}）'
                retry = False
            if not retry or retries >= 4:
                respond(request['id'], False, error=message)
                return
            await asyncio.sleep(0.4 * (2 ** retries) + random.uniform(0, 0.2))
            retries += 1


async def dispatch(request, semaphore):
    try:
        await asyncio.wait_for(handle(request, semaphore), timeout=110)
    except asyncio.TimeoutError:
        respond(request['id'], False, error='语音请求超时')


async def main():
    semaphore = asyncio.Semaphore(4)
    pending = {}
    respond('ready', True)
    while line := await asyncio.to_thread(sys.stdin.buffer.readline):
        try:
            request = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if 'cancel' in request:
            task = pending.get(request['cancel'])
            if task is not None:
                task.cancel()
            continue
        request_id = request['id']
        task = asyncio.create_task(dispatch(request, semaphore))
        pending[request_id] = task

        def finished(task, req_id=request_id):
            pending.pop(req_id, None)
            if task.cancelled():
                # 确认任务停止写文件后，Node 才能清理临时音频。
                respond(req_id, False, error='语音请求已中止')

        task.add_done_callback(finished)
    if pending:
        await asyncio.gather(*pending.values(), return_exceptions=True)


if __name__ == '__main__':
    asyncio.run(main())
