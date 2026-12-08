/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useEffect, useState } from 'react';
export function ToolingProfile() {
  const [profile, setProfile] = useState<{ label: string; controlUrl?: string } | null>(null);
  useEffect(() => {
    let mounted = true;
    const refresh = () => fetch('/api/tooling-profile').then(response => response.ok ? response.json() : null).then(value => { if (mounted) setProfile(value); }).catch(() => {});
    void refresh(); const timer = window.setInterval(() => { void refresh(); }, 1500);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);
  if (!profile?.controlUrl) return null;
  return <a href={profile.controlUrl} className="inline-flex max-w-full flex-col rounded border border-amber-300 bg-amber-50 px-3 py-1 text-sm font-semibold leading-tight text-amber-900"><span>{profile.label}</span><span className="text-xs font-normal">Switch environment ↗</span></a>;
}
