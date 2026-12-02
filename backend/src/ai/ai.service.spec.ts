import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiService } from './ai.service';

describe('AiService', () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    delete process.env.GEMINI_MODEL;
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalKey;
    }
    if (originalModel === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = originalModel;
    }
  });

  it('throws 503 AI_NOT_CONFIGURED when GEMINI_API_KEY is missing', async () => {
    delete process.env.GEMINI_API_KEY;
    const service = new AiService();

    await expect(service.generateDiagram('Login flow')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns hydrated StarGraph diagram on valid structured response', async () => {
    const payload = {
      name: 'User Authentication Flow',
      type: 'flowchart',
      shapes: [
        {
          id: 'n1',
          type: 'flowchart_start_end',
          label: 'Start',
          x: 100,
          y: 80,
          width: 130,
          height: 50,
        },
        {
          id: 'n2',
          type: 'flowchart_process',
          label: 'Verify Credentials',
          x: 100,
          y: 220,
          width: 160,
          height: 70,
        },
      ],
      connectors: [
        {
          id: 'e1',
          fromShapeId: 'n1',
          fromPoint: 'bottom',
          toShapeId: 'n2',
          toPoint: 'top',
          style: 'orthogonal',
          startArrow: 'none',
          endArrow: 'arrow',
          dashed: false,
          label: 'Submit',
        },
      ],
    };

    fetchSpy.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'internal reasoning' },
                { text: JSON.stringify(payload) },
              ],
            },
          },
        ],
      }),
    );

    const service = new AiService();
    const result = await service.generateDiagram(
      'Create a user authentication flow',
    );

    expect(result.name).toBe('User Authentication Flow');
    expect(result.type).toBe('flowchart');
    expect(result.shapes).toHaveLength(2);
    expect(result.shapes[0]).toMatchObject({
      id: 'n1',
      type: 'flowchart_start_end',
      rotation: 0,
      zIndex: 1,
    });
    expect(result.shapes[0].style).toMatchObject({
      fill: '#EEF2FF',
      stroke: '#6366F1',
    });
    expect(result.shapes[0].textStyle.bold).toBe(true);
    expect(result.connectors).toEqual([
      {
        id: 'e1',
        from: { shapeId: 'n1', point: 'bottom' },
        to: { shapeId: 'n2', point: 'top' },
        style: 'orthogonal',
        startArrow: 'none',
        endArrow: 'arrow',
        dashed: false,
        stroke: '#64748B',
        strokeWidth: 1.5,
        label: 'Submit',
      },
    ]);
  });

  it('throws 502 INVALID_AI_PAYLOAD for unknown shape types', async () => {
    fetchSpy.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    name: 'Bad Shape',
                    type: 'flowchart',
                    shapes: [
                      {
                        id: 'n1',
                        type: 'invented_shape',
                        label: 'Invalid',
                        x: 80,
                        y: 80,
                        width: 120,
                        height: 60,
                      },
                    ],
                    connectors: [],
                  }),
                },
              ],
            },
          },
        ],
      }),
    );

    const service = new AiService();
    await expect(service.generateDiagram('Bad shape')).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('throws 502 INVALID_AI_PAYLOAD when connector references missing shape', async () => {
    fetchSpy.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    name: 'Dangling Edge',
                    type: 'flowchart',
                    shapes: [
                      {
                        id: 'n1',
                        type: 'flowchart_process',
                        label: 'Step 1',
                        x: 80,
                        y: 80,
                        width: 140,
                        height: 70,
                      },
                    ],
                    connectors: [
                      {
                        id: 'e1',
                        fromShapeId: 'n1',
                        fromPoint: 'bottom',
                        toShapeId: 'missing_node',
                        toPoint: 'top',
                        style: 'orthogonal',
                        startArrow: 'none',
                        endArrow: 'arrow',
                        dashed: false,
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    );

    const service = new AiService();
    await expect(service.generateDiagram('Dangling edge')).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('throws 502 INVALID_AI_RESPONSE on malformed JSON output', async () => {
    fetchSpy.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ text: '{not-valid-json' }],
            },
          },
        ],
      }),
    );

    const service = new AiService();
    await expect(service.generateDiagram('Malformed')).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('throws 429 AI_RATE_LIMITED when upstream returns 429', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
        status: 429,
      }),
    );

    const service = new AiService();
    try {
      await service.generateDiagram('Rate limited');
      fail('Expected HttpException');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('throws 504 AI_TIMEOUT on request timeout', async () => {
    const timeoutErr = new Error('The operation was aborted due to timeout');
    timeoutErr.name = 'TimeoutError';
    fetchSpy.mockRejectedValueOnce(timeoutErr);

    const service = new AiService();
    await expect(service.generateDiagram('Timeout')).rejects.toThrow(
      GatewayTimeoutException,
    );
  });

  it('falls back to gemini-3.5-flash-lite when primary model returns 503', async () => {
    const fallbackPayload = {
      name: 'Fallback Flow',
      type: 'flowchart',
      shapes: [
        {
          id: 'n1',
          type: 'flowchart_start_end',
          label: 'Start',
          x: 80,
          y: 80,
          width: 130,
          height: 50,
        },
      ],
      connectors: [],
    };

    fetchSpy
      .mockResolvedValueOnce(
        new Response('Service Unavailable', { status: 503 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(fallbackPayload) }],
              },
            },
          ],
        }),
      );

    const service = new AiService();
    const result = await service.generateDiagram('Fallback flow');

    expect(result.name).toBe('Fallback Flow');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0]?.[0]).toContain('gemini-3.5-flash:');
    expect(fetchSpy.mock.calls[1]?.[0]).toContain('gemini-3.5-flash-lite:');
  });

  it('throws ServiceUnavailableException when all candidate models return 503', async () => {
    fetchSpy
      .mockResolvedValueOnce(new Response('Overloaded', { status: 503 }))
      .mockResolvedValueOnce(new Response('Overloaded', { status: 503 }));

    const service = new AiService();
    await expect(service.generateDiagram('All overloaded')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('expands prompt with currentDiagram and promptHistory in update mode', async () => {
    const updatedPayload = {
      name: 'User Authentication Flow',
      type: 'flowchart',
      shapes: [
        {
          id: 'start',
          type: 'flowchart_start_end',
          label: 'Start',
          x: 100,
          y: 80,
          width: 130,
          height: 50,
        },
        {
          id: 'mfa',
          type: 'flowchart_process',
          label: 'Verify OTP',
          x: 340,
          y: 80,
          width: 150,
          height: 70,
        },
      ],
      connectors: [
        {
          id: 'c1',
          fromShapeId: 'start',
          fromPoint: 'right',
          toShapeId: 'mfa',
          toPoint: 'left',
          style: 'orthogonal',
          startArrow: 'none',
          endArrow: 'arrow',
          dashed: false,
        },
      ],
    };

    fetchSpy.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(updatedPayload) }],
            },
          },
        ],
      }),
    );

    const service = new AiService();
    const result = await service.generateDiagram({
      prompt: 'Add MFA verification step',
      mode: 'update',
      promptHistory: ['Create a user authentication flow'],
      currentDiagram: {
        name: 'User Authentication Flow',
        type: 'flowchart',
        shapes: [
          {
            id: 'start',
            type: 'flowchart_start_end',
            label: 'Start',
            x: 100,
            y: 80,
            width: 130,
            height: 50,
          },
        ],
        connectors: [],
      },
    });

    expect(result.shapes).toHaveLength(2);
    const sentInit = fetchSpy.mock.calls[0]?.[1];
    const rawBody = typeof sentInit?.body === 'string' ? sentInit.body : '';
    const sentBody = JSON.parse(rawBody) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    const sentPrompt = sentBody.contents[0].parts[0].text;
    expect(sentPrompt).toContain('Previous session prompts:');
    expect(sentPrompt).toContain('Create a user authentication flow');
    expect(sentPrompt).toContain('Current diagram JSON:');
    expect(sentPrompt).toContain('"id":"start"');
    expect(sentPrompt).toContain('Keep existing (x, y, width, height)');
    expect(sentPrompt).toContain('Add MFA verification step');
  });

  it('ignores currentDiagram and sends raw prompt in replace mode', async () => {
    const freshPayload = {
      name: 'Fresh Flow',
      type: 'flowchart',
      shapes: [
        {
          id: 'n1',
          type: 'flowchart_start_end',
          label: 'Begin',
          x: 80,
          y: 80,
          width: 130,
          height: 50,
        },
      ],
      connectors: [],
    };

    fetchSpy.mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(freshPayload) }],
            },
          },
        ],
      }),
    );

    const service = new AiService();
    await service.generateDiagram({
      prompt: 'Create a fresh checkout flow',
      mode: 'replace',
      promptHistory: ['Old prompt'],
      currentDiagram: {
        name: 'Old Diagram',
        type: 'flowchart',
        shapes: [
          {
            id: 'old_node',
            type: 'flowchart_process',
            label: 'Old Node',
            x: 100,
            y: 100,
            width: 140,
            height: 70,
          },
        ],
        connectors: [],
      },
    });

    const sentInit = fetchSpy.mock.calls[0]?.[1];
    const rawBody = typeof sentInit?.body === 'string' ? sentInit.body : '';
    const sentBody = JSON.parse(rawBody) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    expect(sentBody.contents[0].parts[0].text).toBe(
      'Create a fresh checkout flow',
    );
  });
});
