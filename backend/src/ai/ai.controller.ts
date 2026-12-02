import {
  BadRequestException,
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { AiService } from './ai.service';

const MAX_PROMPT_LENGTH = 2000;

function readPrompt(body: unknown): string {
  const prompt = (body as Record<string, unknown> | null | undefined)?.prompt;
  if (typeof prompt !== 'string') {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      code: 'INVALID_PROMPT',
      message: 'Provide a diagram prompt as a string.',
    });
  }

  const trimmed = prompt.trim();
  if (trimmed.length < 3 || trimmed.length > MAX_PROMPT_LENGTH) {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      code: 'INVALID_PROMPT',
      message: `Enter a diagram prompt between 3 and ${MAX_PROMPT_LENGTH} characters.`,
    });
  }

  return trimmed;
}

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('generate-diagram')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async generateDiagram(@Body() body: unknown) {
    const prompt = readPrompt(body);
    const diagram = await this.aiService.generateDiagram(prompt);
    return { diagram };
  }
}
