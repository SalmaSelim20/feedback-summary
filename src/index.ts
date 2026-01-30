export interface Env {
	DB: D1Database;
	AI: Ai;
}

interface Feedback {
	id: number;
	source: string;
	content: string;
	sentiment: string | null;
	category: string | null;
	urgency: string;
	created_at: string;
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);

		// Simple routing
		if (url.pathname === '/') {
			return new Response(
				JSON.stringify({
					message: 'Feedback Aggregation API',
					endpoints: {
						'/summary': 'Get AI-generated daily feedback summary',
						'/feedback': 'Get all feedback entries',
					},
				}),
				{ headers: { 'Content-Type': 'application/json' } }
			);
		}

		if (url.pathname === '/feedback') {
			// Get all feedback from D1
			const { results } = await env.DB.prepare('SELECT * FROM feedback ORDER BY created_at DESC').all();
			return new Response(JSON.stringify(results, null, 2), {
				headers: { 'Content-Type': 'application/json' },
			});
		}

		if (url.pathname === '/summary') {
			// Get all feedback
			const { results } = await env.DB.prepare('SELECT * FROM feedback ORDER BY created_at DESC').all<Feedback>();

			if (!results || results.length === 0) {
				return new Response(JSON.stringify({ error: 'No feedback found' }), {
					status: 404,
					headers: { 'Content-Type': 'application/json' },
				});
			}

			// Format feedback for AI analysis
			const feedbackText = results
				.map((f) => `[${f.source}] (${f.urgency} priority): ${f.content}`)
				.join('\n');

			// Use Workers AI to generate summary
			const aiResponse = await env.AI.run('@cf/meta/llama-3.1-8b-instruct' as any, {
				messages: [
					{
						role: 'system',
						content:
							'You are a product manager assistant. Analyze customer feedback and provide: 1) Key themes, 2) Sentiment analysis, 3) Urgent issues, 4) Actionable recommendations.',
					},
					{
						role: 'user',
						content: `Analyze this customer feedback and provide a concise daily summary:\n\n${feedbackText}`,
					},
				],
			});

			// Count feedback by source and urgency
			const stats = {
				total: results.length,
				by_source: {} as Record<string, number>,
				by_urgency: {} as Record<string, number>,
			};

			results.forEach((f) => {
				stats.by_source[f.source] = (stats.by_source[f.source] || 0) + 1;
				stats.by_urgency[f.urgency] = (stats.by_urgency[f.urgency] || 0) + 1;
			});

			return new Response(
				JSON.stringify(
					{
						date: new Date().toISOString().split('T')[0],
						stats,
						ai_summary: aiResponse,
						raw_feedback: results,
					},
					null,
					2
				),
				{
					headers: { 'Content-Type': 'application/json' },
				}
			);
		}

		if (url.pathname === '/dashboard') {
			// Get all feedback
			const { results } = await env.DB.prepare('SELECT * FROM feedback ORDER BY created_at DESC').all<Feedback>();

			if (!results || results.length === 0) {
				return new Response('<h1>No feedback found</h1>', {
					headers: { 'Content-Type': 'text/html' },
				});
			}

			// Format feedback for AI
			const feedbackText = results
				.map((f) => `[${f.source}] (${f.urgency} priority): ${f.content}`)
				.join('\n');

			// Get AI summary
			const aiResponse: any = await env.AI.run('@cf/meta/llama-3.1-8b-instruct' as any, {
				messages: [
					{
						role: 'system',
						content:
							'You are a PM assistant. Analyze feedback and provide ONLY: 1) Top 3 urgent issues, 2) Top 3 themes, 3) One sentence action for each urgent issue. Be concise.',
					},
					{
						role: 'user',
						content: `Analyze this feedback:\n\n${feedbackText}`,
					},
				],
			});

			// Count stats
			const stats = {
				total: results.length,
				by_urgency: {} as Record<string, number>,
			};
			results.forEach((f) => {
				stats.by_urgency[f.urgency] = (stats.by_urgency[f.urgency] || 0) + 1;
			});

			// Create HTML dashboard
			const html = `
<!DOCTYPE html>
<html>
<head>
	<meta charset="UTF-8">
    <title>Feedback Dashboard - ${new Date().toLocaleDateString()}</title>
    <style>
        body { font-family: system-ui; max-width: 1200px; margin: 40px auto; padding: 20px; background: #f5f5f5; }
        .card { background: white; padding: 24px; margin: 20px 0; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
        .header { font-size: 32px; font-weight: bold; margin-bottom: 8px; }
        .stats { display: flex; gap: 20px; margin: 20px 0; }
        .stat { background: #f0f0f0; padding: 16px; border-radius: 6px; flex: 1; text-align: center; }
        .stat-number { font-size: 36px; font-weight: bold; color: #333; }
        .stat-label { font-size: 14px; color: #666; margin-top: 4px; }
        .high { background: #fee; }
        .medium { background: #ffeaa7; }
        .low { background: #dfe6e9; }
        .ai-summary { background: #e8f4ff; padding: 20px; border-radius: 6px; white-space: pre-wrap; line-height: 1.6; }
        .feedback-item { border-left: 4px solid #ddd; padding: 12px; margin: 12px 0; background: #fafafa; }
        .feedback-item.high { border-left-color: #d63031; }
        .feedback-item.medium { border-left-color: #fdcb6e; }
        .feedback-item.low { border-left-color: #74b9ff; }
        .source { font-weight: bold; color: #0984e3; }
        .urgency { display: inline-block; padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: bold; }
        .urgency.high { background: #d63031; color: white; }
        .urgency.medium { background: #fdcb6e; color: #333; }
        .urgency.low { background: #74b9ff; color: white; }
    </style>
</head>
<body>
    <div class="header">📊 Daily Feedback Summary</div>
    <div style="color: #666; margin-bottom: 20px;">${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</div>
    
    <div class="stats">
        <div class="stat">
            <div class="stat-number">${stats.total}</div>
            <div class="stat-label">Total Feedback</div>
        </div>
        <div class="stat high">
            <div class="stat-number">${stats.by_urgency.high || 0}</div>
            <div class="stat-label">High Priority</div>
        </div>
        <div class="stat medium">
            <div class="stat-number">${stats.by_urgency.medium || 0}</div>
            <div class="stat-label">Medium Priority</div>
        </div>
        <div class="stat low">
            <div class="stat-number">${stats.by_urgency.low || 0}</div>
            <div class="stat-label">Low Priority</div>
        </div>
    </div>

    <div class="card">
        <h2>🤖 AI Analysis</h2>
        <div class="ai-summary">${aiResponse.response}</div>
    </div>

    <div class="card">
        <h2>📋 All Feedback (${results.length} items)</h2>
        ${results
			.map(
				(f) => `
            <div class="feedback-item ${f.urgency}">
                <span class="source">${f.source}</span>
                <span class="urgency ${f.urgency}">${f.urgency.toUpperCase()}</span>
                <div style="margin-top: 8px;">${f.content}</div>
            </div>
        `
			)
			.join('')}
    </div>
</body>
</html>`;

			return new Response(html, {
				headers: { 'Content-Type': 'text/html' },
			});
		}

		return new Response('Not Found', { status: 404 });
	},
};

