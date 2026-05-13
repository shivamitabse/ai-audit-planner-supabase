import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { reportId, email, company, role, isConsultation, totalAnnualSavings, summary } = await req.json()

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // 1. Save Lead
    const { error: leadError } = await supabase.from('leads').insert({
      report_id: reportId,
      email,
      company,
      role,
      is_consultation: isConsultation
    })

    if (leadError) throw leadError

    // 2. Send Email via Resend
    const reportUrl = `${req.headers.get('origin')}/audit/${reportId}`
    
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${Deno.env.get('VITE_RESEND_API_KEY')}`
      },
      body: JSON.stringify({
        from: 'AI Spendly <onboarding@resend.dev>',
        to: email,
        subject: isConsultation ? 'Consultation Request & AI Spend Audit' : 'Your AI Spend Audit Report',
        html: `
          <h1>Your AI Spend Report is Ready!</h1>
          <p>Potential Savings: <strong>$${totalAnnualSavings.toLocaleString()}/year</strong></p>
          <p>View Report: <a href="${reportUrl}">${reportUrl}</a></p>
          <br/>
          <p><strong>Summary:</strong></p>
          <p>${summary}</p>
        `
      })
    })

    return new Response(
      JSON.stringify({ success: true }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
