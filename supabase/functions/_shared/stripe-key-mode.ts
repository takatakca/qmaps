export function stripeKeyMode(key: string): "test" | "live" | null {
  const mode = /^(?:sk|rk)_(test|live)_/.exec(key)?.[1];
  return mode === "test" || mode === "live" ? mode : null;
}

export function stripeModeMismatch(corsHeaders: Record<string, string>) {
  return new Response(JSON.stringify({ error: "provider_mode_mismatch" }), {
    status: 503,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
