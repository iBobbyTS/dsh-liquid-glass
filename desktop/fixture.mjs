import { app } from 'electron';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function initializeFixture(state) {
  const responder = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404).end();
      return;
    }
    req.resume();
    req.on('end', () => {
      const event = (delta, reason = null) => `data: ${JSON.stringify({
        id: 'chatcmpl-glass-pilot', object: 'chat.completion.chunk', created: 0,
        model: 'glass-pilot', choices: [{ index: 0, delta, finish_reason: reason }],
      })}\n\n`;
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      res.end(event({role: 'assistant'}) + event({content: '这是隔离测试的本地回复。可以切换左栏的「玻璃」按钮比较 Web 和原生模式。'}) +
        event({}, 'stop') + 'data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => {
    responder.once('error', reject);
    responder.listen(0, '127.0.0.1', resolve);
  });
  app.on('will-quit', () => responder.close());
  process.env.DSH_GLASS_FIXTURE_API_KEY = 'test-local';
  const profile = join(state, 'dsh', 'profiles', 'desktop');
  mkdirSync(join(state, 'workspace'), {recursive: true, mode: 0o700});
  const modules = join(profile, 'node_modules');
  mkdirSync(join(modules, '@local'), {recursive: true, mode: 0o700});
  const bundles = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'];
  for (const [name, directory] of [
    ['@local/hatch-dsh-theme-cyrene-reverie', 'pilot-theme'],
    ['@local/dsh-liquid-glass', 'liquid-glass-plugin'],
  ]) {
    const source = join(process.resourcesPath, directory);
    const destination = join(modules, name);
    let current;
    try { current = readlinkSync(destination); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!existsSync(source)) {
      if (current) unlinkSync(destination);
      continue;
    }
    if (current !== source) {
      if (current) unlinkSync(destination);
      symlinkSync(source, destination, 'dir');
    }
    bundles.push(name);
  }
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop', private: true,
    dsh: { profile: { bundles: bundles } },
  }, null, 2) + '\n', {mode: 0o600});
  writeFileSync(join(profile, 'cordis.yml'), '[]\n', {mode: 0o600});
  writeFileSync(join(profile, 'cordis.patch.yml'), `- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      glass-pilot:
        displayName: Local Glass Pilot
        api: openai-completions
        baseURL: http://127.0.0.1:${responder.address().port}/v1
        apiKeyEnv: DSH_GLASS_FIXTURE_API_KEY
        models:
          - id: glass-pilot
            name: Local Glass Pilot
            contextWindow: 32768
            maxTokens: 4096
            input: [text]
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: glass-pilot
    model: glass-pilot
`, {mode: 0o600});
}
