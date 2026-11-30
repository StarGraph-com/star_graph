import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

const projectUrl = 'https://stargraph-tests.supabase.co';
const geminiKey = 'gemini-secret-test-key';
const user = {
  id: 'e58c052a-f3b7-4bbc-b66a-049a16abd9d0',
  email: 'user@example.com',
};
const token = 'valid.access.token';

const diagram = {
  title: 'Checkout',
  diagramType: 'flowchart',
  direction: 'TB',
  nodes: [
    { id: 'start', type: 'flowchart_start_end', label: 'Start' },
    { id: 'pay', type: 'flowchart_process', label: 'Pay' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'pay', kind: 'flow' }],
};

type ApiBody = {
  model?: string;
  diagram: { nodes: Array<Record<string, unknown>> };
  error: { code: string; retryable: boolean; retryAfterSeconds?: number };
};

const bodyOf = (res: { body: unknown }) => res.body as ApiBody;
const urlOf = (input: string | URL | Request) =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url;

function geminiText(text: string, finishReason = 'STOP') {
  return Response.json({
    candidates: [{ content: { parts: [{ text }] }, finishReason }],
  });
}

describe('AI diagram API', () => {
  let app: INestApplication<App>;
  let upstream: jest.SpiedFunction<typeof fetch>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ onModuleInit: jest.fn(), onModuleDestroy: jest.fn() })
      .compile();
    app = module.createNestApplication();
    await app.init();
    upstream = jest.spyOn(globalThis, 'fetch');
  });

  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      SUPABASE_URL: projectUrl,
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      GEMINI_API_KEY: geminiKey,
      GEMINI_MODEL: 'gemini-test-flash',
      GEMINI_FALLBACK_MODEL: 'gemini-fallback-flash',
      GEMINI_TOTAL_TIMEOUT_MS: '180000',
      AI_REQUESTS_PER_MINUTE: '1000',
    });
    upstream.mockReset().mockImplementation((input) => {
      const url = urlOf(input);
      if (url.startsWith(`${projectUrl}/auth/v1/user`)) {
        return Promise.resolve(Response.json(user));
      }
      return Promise.reject(new Error(`Unexpected upstream request ${url}`));
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  const post = (body: object) =>
    request(app.getHttpServer())
      .post('/ai/diagrams')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  function mockGemini(...responses: Array<Response | Error | DOMException>) {
    const auth = upstream.getMockImplementation()!;
    upstream.mockImplementation((input, init) => {
      const url = urlOf(input);
      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        const next = responses.shift();
        if (!next) return Promise.reject(new Error('No more Gemini responses'));
        return next instanceof Response
          ? Promise.resolve(next)
          : Promise.reject(next);
      }
      return auth(input, init);
    });
  }

  it('requires a signed-in user', async () => {
    await request(app.getHttpServer())
      .post('/ai/diagrams')
      .send({ prompt: 'A flow' })
      .expect(401);
  });

  it('validates the prompt before calling Gemini', async () => {
    const res = await post({ prompt: '  ' }).expect(400);
    expect(bodyOf(res).error).toMatchObject({
      code: 'INVALID_PROMPT',
      retryable: false,
    });
    expect(upstream).not.toHaveBeenCalledWith(
      expect.stringContaining('generativelanguage'),
      expect.anything(),
    );
  });

  it('calls Gemini with structured output and returns a laid-out diagram', async () => {
    mockGemini(geminiText(JSON.stringify(diagram)));

    const res = await post({
      prompt: 'Checkout flow',
      diagramType: 'flowchart',
    })
      .expect(200)
      .expect('Cache-Control', 'no-store');

    expect(bodyOf(res).model).toBe('gemini-test-flash');
    expect(bodyOf(res).diagram.nodes).toHaveLength(2);
    for (const node of bodyOf(res).diagram.nodes) {
      for (const key of ['x', 'y', 'width', 'height']) {
        expect(typeof node[key]).toBe('number');
      }
    }
    expect(JSON.stringify(res.body)).not.toContain(geminiKey);

    const call = upstream.mock.calls.find(([url]) =>
      urlOf(url).includes('generativelanguage'),
    )!;
    expect(call[0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-flash:generateContent',
    );
    const init = call[1]!;
    expect(init.headers).toMatchObject({ 'x-goog-api-key': geminiKey });
    const body = JSON.parse(init.body as string) as {
      generationConfig: {
        responseMimeType: string;
        responseSchema: { required: string[] };
      };
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema.required).toEqual(
      expect.arrayContaining(['nodes', 'edges']),
    );
    expect(body.contents[0].parts[0].text).toContain('Checkout flow');
  });

  it('retries once when Gemini returns a broken diagram', async () => {
    const broken = {
      ...diagram,
      edges: [{ id: 'x', source: 'start', target: 'ghost', kind: 'flow' }],
    };
    mockGemini(
      geminiText(JSON.stringify(broken)),
      geminiText(JSON.stringify(diagram)),
    );
    await post({ prompt: 'Checkout flow' }).expect(200);
  });

  it('reports malformed output after retrying', async () => {
    mockGemini(geminiText('{not json'), geminiText('{"title": 1}'));
    const res = await post({ prompt: 'Checkout flow' }).expect(502);
    expect(bodyOf(res).error).toMatchObject({
      code: 'AI_INVALID_RESPONSE',
      retryable: true,
    });
  });

  it('maps upstream rate limits with a retry hint', async () => {
    mockGemini(
      Response.json(
        {
          error: {
            status: 'RESOURCE_EXHAUSTED',
            message: 'quota details',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '17s',
              },
            ],
          },
        },
        { status: 429 },
      ),
    );
    const res = await post({ prompt: 'Checkout flow' }).expect(429);
    expect(bodyOf(res).error).toMatchObject({
      code: 'AI_RATE_LIMITED',
      retryAfterSeconds: 17,
    });
    expect(JSON.stringify(res.body)).not.toContain('quota details');
  });

  it('falls back to the second model when the primary is overloaded', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_FALLBACK_MODEL: 'gemini-backup-flash',
    });
    mockGemini(
      Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 }),
      geminiText(JSON.stringify(diagram)),
    );
    const res = await post({ prompt: 'Checkout flow' }).expect(200);
    expect(bodyOf(res).model).toBe('gemini-backup-flash');
    const urls = upstream.mock.calls
      .map(([url]) => urlOf(url))
      .filter((url) => url.includes('generativelanguage'));
    expect(urls).toEqual([
      expect.stringContaining('/gemini-test-flash:generateContent'),
      expect.stringContaining('/gemini-backup-flash:generateContent'),
    ]);
  });

  it('reports a retired model when the fallback is retired too', async () => {
    mockGemini(
      Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }),
      Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }),
    );
    const res = await post({ prompt: 'Checkout flow' }).expect(503);
    expect(bodyOf(res).error.code).toBe('AI_NOT_CONFIGURED');
  });

  it('does not fall back when disabled', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_FALLBACK_MODEL: '',
    });
    mockGemini(
      Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 }),
    );
    const res = await post({ prompt: 'Checkout flow' }).expect(502);
    expect(bodyOf(res).error).toMatchObject({
      code: 'AI_UNAVAILABLE',
      retryable: true,
    });
  });

  it('maps timeouts when both models stall', async () => {
    mockGemini(
      new DOMException('The operation timed out.', 'TimeoutError'),
      new DOMException('The operation timed out.', 'TimeoutError'),
    );
    const res = await post({ prompt: 'Checkout flow' }).expect(504);
    expect(bodyOf(res).error.code).toBe('AI_TIMEOUT');
  });

  it('falls back when the primary model stalls', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_FALLBACK_MODEL: 'gemini-backup-flash',
    });
    mockGemini(
      new DOMException('The operation timed out.', 'TimeoutError'),
      geminiText(JSON.stringify(diagram)),
    );
    const res = await post({ prompt: 'Checkout flow' }).expect(200);
    expect(bodyOf(res).model).toBe('gemini-backup-flash');
  });

  it('stops when the total time budget is spent', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_TOTAL_TIMEOUT_MS: '1000',
    });
    const res = await post({ prompt: 'Checkout flow' }).expect(504);
    expect(bodyOf(res).error.code).toBe('AI_TIMEOUT');
  });

  it('maps safety blocks and bad keys', async () => {
    mockGemini(Response.json({ promptFeedback: { blockReason: 'SAFETY' } }));
    expect(
      bodyOf(await post({ prompt: 'Checkout flow' }).expect(422)).error.code,
    ).toBe('AI_BLOCKED');

    mockGemini(
      Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 }),
    );
    expect(
      bodyOf(await post({ prompt: 'Checkout flow' }).expect(503)).error.code,
    ).toBe('AI_NOT_CONFIGURED');
  });

  it('reports a missing API key without calling Gemini', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_API_KEY: '',
    });
    const res = await post({ prompt: 'Checkout flow' }).expect(503);
    expect(bodyOf(res).error.code).toBe('AI_NOT_CONFIGURED');
  });

  it('limits requests per user', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      AI_REQUESTS_PER_MINUTE: '1',
    });
    mockGemini(geminiText(JSON.stringify(diagram)));
    // The service keeps state across tests, so use a fresh user id.
    const auth = upstream.getMockImplementation()!;
    upstream.mockImplementation((input, init) =>
      urlOf(input).includes('/auth/v1/user')
        ? Promise.resolve(Response.json({ ...user, id: 'rate-limit-user' }))
        : auth(input, init),
    );
    await post({ prompt: 'Checkout flow' }).expect(200);
    const res = await post({ prompt: 'Checkout flow' }).expect(429);
    expect(bodyOf(res).error).toMatchObject({
      code: 'AI_RATE_LIMITED',
      retryable: true,
    });
  });
});
