import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { GoogleGenerativeAI } from "https://esm.sh/@google/generative-ai@0.11.0"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  // Handle CORS
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { teamSize, tools, primaryUseCase, email, company, role, isConsultation } = await req.json()

    // 1. RUN AUDIT ENGINE (Logic migrated from auditEngine.js)
    const PRICING_DATA = {
      'Cursor': { Pro: 20, Business: 40 },
      'GitHub Copilot': { Individual: 10, Business: 19, Enterprise: 39 },
      'Claude': { Pro: 20, Team: 30 },
      'ChatGPT': { Plus: 20, Team: 30, Enterprise: 60 },
      'Gemini': { Advanced: 20 },
      'Windsurf': { Pro: 20 }
    };

    const recommendations = [];
    let totalMonthlySavings = 0;
    const activeToolNames = tools.map(t => t.name);

    tools.forEach(tool => {
      const { name, plan, seats, monthlySpend } = tool;
      const currentSpend = Number(monthlySpend);
      const costPerSeat = currentSpend / seats;

      if (!name.includes('API') && teamSize <= 20 && (plan.toLowerCase().includes('enterprise') || plan.toLowerCase().includes('business') || costPerSeat > 30)) {
        let optimalCostPerSeat = 20;
        if (PRICING_DATA[name]) {
          const plans = PRICING_DATA[name];
          optimalCostPerSeat = plans.Pro || plans.Plus || plans.Individual || plans.Team || 20;
        }
        const savings = currentSpend - (optimalCostPerSeat * seats);
        if (savings > 0) {
          recommendations.push({ tool: name, message: `Downgrade ${name} from ${plan} to save money.`, savings });
          totalMonthlySavings += savings;
        }
      }
    });

    const auditResults = {
      recommendations,
      totalMonthlySavings,
      totalAnnualSavings: totalMonthlySavings * 12,
      currentMonthlySpend: tools.reduce((sum, t) => sum + Number(t.monthlySpend), 0)
    };

    // 2. GENERATE AI SUMMARY
    let summary = "Failed to generate AI summary";
    try {
      const genAI = new GoogleGenerativeAI(Deno.env.get('VITE_GEMINI_API_KEY')!)
      const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash-latest" })
      const prompt = `Write a personalized 80-word AI spend audit summary for a team of ${teamSize}. Current spend: $${auditResults.currentMonthlySpend}. Potential savings: $${auditResults.totalAnnualSavings}/yr. Findings: ${JSON.stringify(recommendations)}.`
      
      const result = await model.generateContent(prompt)
      summary = result.response.text()
    } catch (aiError) {
      console.error("AI Generation Error:", aiError.message);
    }

    // 3. SAVE TO DATABASE
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const reportId = crypto.randomUUID()
    
    // Save Audit
    await supabase.from('audits').insert({
      report_id: reportId,
      data: JSON.stringify({ teamSize, tools, primaryUseCase }),
      summary,
      recommendations: JSON.stringify(recommendations),
      total_monthly_savings: totalMonthlySavings,
      total_annual_savings: totalMonthlySavings * 12
    })

    // Save Lead (if email provided)
    if (email) {
      await supabase.from('leads').insert({
        report_id: reportId,
        email,
        company,
        role,
        is_consultation: isConsultation
      })

      // 4. SEND EMAIL VIA RESEND
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${Deno.env.get('VITE_RESEND_API_KEY')}`
        },
        body: JSON.stringify({
          from: 'AI Spendly <onboarding@resend.dev>',
          to: email,
          subject: 'Your AI Spend Audit Report',
          html: `<h1>Your report is ready!</h1><p>Potential Savings: $${auditResults.totalAnnualSavings}/yr</p><p>${summary}</p>`
        })
      })
    }

    return new Response(
      JSON.stringify({ success: true, reportId, auditResults, summary }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    console.error("EDGE FUNCTION ERROR:", error.message);
    return new Response(
      JSON.stringify({ 
        error: "Internal Server Error", 
        details: error.message,
        stack: error.stack 
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
