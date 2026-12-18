import { createAgent, createCommentator, testProvider } from '@ww/ai';
import { runGame } from '@ww/engine';
import { createApp } from './app';
import { lanInfo } from './lan';

try {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('PORT 必须是 0 到 65535 的整数');
  const app = await createApp({ runGame, createAgent, createCommentator, testProvider });
  try {
    const address = await app.listen({ host, port });
    console.log('月夜议会服务已启动 ' + address);
    const lan = lanInfo(app.server.address());
    if (lan.reachable) console.log('局域网地址 · ' + (lan.urls.join('、') || '未找到非内部 IPv4 地址'));
    const shutdown = () => {
      void app.close().catch(() => {
        console.error('关闭服务时发生错误');
        process.exitCode = 1;
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (error) {
    await app.close();
    throw error;
  }
} catch (error) {
  console.error('月夜议会启动失败', error instanceof Error ? error.message : '');
  process.exitCode = 1;
}
