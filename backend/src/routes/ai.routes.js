import { Router } from "express";
import { getGroqClient, GROQ_MODEL } from "../config/groq.js";

const router = Router();

router.post("/analyze", async (req, res, next) => {
  try {
    const { scenario } = req.body ?? {};

    if (typeof scenario !== "string" || scenario.trim().length < 10) {
      return res.status(400).json({
        success: false,
        message: "Scenario must be a string containing at least 10 characters."
      });
    }

    if (scenario.length > 5000) {
      return res.status(400).json({
        success: false,
        message: "Scenario must not exceed 5000 characters."
      });
    }

    const groq = getGroqClient();

    const completion = await groq.chat.completions.create({
      model: GROQ_MODEL,
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content: `You are AUTOPILOT QA, an expert software quality assurance analyst.
Analyze the user's software test scenario.
Return only valid JSON with this structure:
{
  "summary": "short analysis",
  "testCases": [
    {
      "title": "test case title",
      "steps": ["step 1", "step 2"],
      "expectedResult": "expected result",
      "priority": "high | medium | low"
    }
  ],
  "potentialBugs": [
    {
      "description": "possible bug",
      "severity": "critical | high | medium | low",
      "suggestedFix": "suggested fix"
    }
  ]
}
Do not claim that you executed tests. Distinguish possible bugs from confirmed bugs.`
        },
        {
          role: "user",
          content: scenario.trim()
        }
      ]
    });

    const content = completion.choices[0]?.message?.content;

    if (!content) {
      return res.status(502).json({
        success: false,
        message: "The AI provider returned an empty response."
      });
    }

    let analysis;

    try {
      const cleaned = content
        .replace(/^```json\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();

      analysis = JSON.parse(cleaned);
    } catch {
      return res.status(502).json({
        success: false,
        message: "The AI provider returned an invalid analysis format."
      });
    }

    return res.status(200).json({
      success: true,
      model: GROQ_MODEL,
      analysis
    });
  } catch (error) {
    if (error.status === 503) {
      return res.status(503).json({
        success: false,
        message: "Groq API key is not configured."
      });
    }

    console.error("AI analysis error:", error.message);
    return next(error);
  }
});

export default router;
