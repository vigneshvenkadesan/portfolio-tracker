import { createAgentUIStreamResponse } from 'ai';
import { NextResponse } from 'next/server';
import { createPortfolioAdvisorAgent } from '../../../server/agents/portfolioAdvisor.ts';
import { repository } from '../../../server/db/repository.ts';
import { apiError, ensureRepositoryReady, guardApiRoute } from '../../../server/lib/apiHelpers.ts';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    await ensureRepositoryReady();
    const auth = await guardApiRoute(request);
    if (auth instanceof NextResponse) return auth;

    const apiKey =
      process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY to enable the AI Portfolio Advisor.',
        },
        { status: 400 }
      );
    }

    const body = (await request.json()) as {
      messages?: unknown[];
      modelId?: string;
      currencyFormat?: 'COMPACT' | 'FULL';
      focusedGoalId?: string;
    };

    if (!Array.isArray(body.messages)) {
      return NextResponse.json({ error: 'messages array is required' }, { status: 400 });
    }

    const settings = await repository.getSettings(auth.userId);

    return await createAgentUIStreamResponse({
      agent: createPortfolioAdvisorAgent(auth.userId),
      uiMessages: body.messages,
      abortSignal: request.signal,
      options: {
        modelId: body.modelId ?? settings.preferredModel,
        currencyFormat: body.currencyFormat ?? settings.currencyFormat,
        focusedGoalId: body.focusedGoalId,
      },
    });
  } catch (err) {
    return apiError(err, 'AI advisor request failed', 500);
  }
}
