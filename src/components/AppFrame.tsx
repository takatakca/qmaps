import { Suspense, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "@/components/ErrorBoundary";
import OfflineBanner from "@/components/OfflineBanner";
import PrivacyConsentBanner from "@/components/PrivacyConsentBanner";

const queryClient = new QueryClient();

export function AppFrame({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <OfflineBanner />
      <BrowserRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }}>
        <PrivacyConsentBanner />
        {children}
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>;
}

export function AppRouteBoundary({ children }: { children: ReactNode }) {
  return <Suspense fallback={
    <div className="min-h-screen bg-background pb-safe pt-safe max-w-lg mx-auto px-4 py-6 space-y-3" role="status" aria-label="Chargement de la page">
      <div className="h-8 w-2/3 rounded-md bg-muted animate-pulse" />
      <div className="h-44 w-full rounded-xl bg-muted animate-pulse" />
      <div className="h-24 w-full rounded-xl bg-muted animate-pulse" />
      <div className="h-24 w-full rounded-xl bg-muted animate-pulse" />
    </div>
  }>
    <ErrorBoundary>{children}</ErrorBoundary>
  </Suspense>;
}
