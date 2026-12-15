// Supabase Edge Function: send-slack
// Despliega con: supabase functions deploy send-slack
// Necesita el secret: SLACK_WEBHOOK_URL

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { quienLlama, permitido, rechazo } from "./acceso.js"; // V141 (copia de supabase/functions/_compartido)

// V141: solo usuarios del ERP. Antes cualquiera con la clave pública (está en la web) podía mandar mensajes a Slack
// en nombre de Rootflow. La cuenta de solo lectura (Instinct) tampoco: no envía nada a terceros.
const REGLAS = { erp: true };

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

serve(async (req) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // V141: control de acceso
  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  const quien = await quienLlama(req, supabase);
  if (!permitido(quien, 'enviar', REGLAS)) return rechazo(quien, corsHeaders);

  try {
    const SLACK_WEBHOOK_URL = Deno.env.get('SLACK_WEBHOOK_URL');
    if (!SLACK_WEBHOOK_URL) {
      return new Response(
        JSON.stringify({ error: 'SLACK_WEBHOOK_URL no configurada en Supabase Edge Functions' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { payload } = await req.json();

    if (!payload) {
      return new Response(
        JSON.stringify({ error: 'Falta el campo payload' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Llamar al webhook de Slack
    const res = await fetch(SLACK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errorText = await res.text();
      return new Response(
        JSON.stringify({ error: `Slack webhook respondió ${res.status}: ${errorText}` }),
        { status: res.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const responseText = await res.text();

    return new Response(
      JSON.stringify({ success: true, response: responseText }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (e) {
    return new Response(
      JSON.stringify({ error: e.message || 'Error desconocido' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
