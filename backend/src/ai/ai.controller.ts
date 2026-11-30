import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { AiException } from './ai.errors';
import { AiService, PROMPT_LIMITS, readDiagramType } from './ai.service';

@Controller('ai')
@UseGuards(AuthGuard)
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('diagrams')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  generate(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const { prompt, diagramType } = (body ?? {}) as Record<string, unknown>;
    const text = typeof prompt === 'string' ? prompt.trim() : '';
    if (text.length < PROMPT_LIMITS.min || text.length > PROMPT_LIMITS.max) {
      throw new AiException('INVALID_PROMPT');
    }
    return this.aiService.generateDiagram({
      userId: request.authUser.id,
      prompt: text,
      diagramType: readDiagramType(diagramType),
    });
  }
}
