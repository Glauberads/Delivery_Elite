import React, { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Play, Volume2, Pause } from "lucide-react";
import { Button } from "@/components/ui/button";

interface VslSmartPlayerProps {
  signupLink: string;
}

/**
 * Player estilo VSL com overlay inicial para ativar o som e barra de tempo padrão.
 */
export function VslSmartPlayer({ signupLink }: VslSmartPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasActivatedSound, setHasActivatedSound] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);

  const handleActivateWithSound = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    video.currentTime = 0;
    void video.play();
    setHasActivatedSound(true);
    setIsPlaying(true);
  };

  const handleTogglePlay = () => {
    const video = videoRef.current;
    if (!video) return;

    if (!hasActivatedSound) {
      handleActivateWithSound();
      return;
    }

    if (video.paused) {
      void video.play();
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  return (
    <section className="mx-auto max-w-5xl px-4 pb-12 pt-2 sm:px-6 md:pb-20">
      <div className="mb-6 text-center">
        <span className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
          Apresentação Oficial • Assista em 2 minutos
        </span>
        <h2 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
          Veja por dentro como o VipDelivery coloca{" "}
          <span className="text-primary">100% do lucro</span> no seu bolso
        </h2>
      </div>

      <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-zinc-950 shadow-2xl">
        <div
          className="relative aspect-video w-full cursor-pointer select-none"
          onClick={handleTogglePlay}
        >
          <video
            ref={videoRef}
            src="/videos/vipdelivery-vsl.mp4"
            autoPlay
            muted
            controls={hasActivatedSound}
            loop={!hasActivatedSound}
            playsInline
            preload="metadata"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            className="h-full w-full object-cover"
          />

          {/* Overlay inicial para ativar som e reiniciar do 0:00 */}
          {!hasActivatedSound && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 backdrop-blur-[1px] transition hover:bg-black/35">
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/20 bg-primary/95 px-7 py-5 text-white shadow-2xl animate-pulse">
                <div className="flex items-center gap-2.5 text-base font-extrabold sm:text-lg">
                  <Volume2 className="h-6 w-6" />
                  <span>Seu vídeo já começou!</span>
                </div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/90">
                  <Play className="h-4 w-4 fill-current" />
                  <span>Clique aqui para ativar o som</span>
                </div>
              </div>
            </div>
          )}

          {/* Indicador discreto de Pause quando usuário pausa manualmente */}
          {hasActivatedSound && !isPlaying && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-white shadow-xl">
                <Play className="ml-1 h-8 w-8 fill-current" />
              </div>
            </div>
          )}

          {hasActivatedSound && isPlaying && (
            <div className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white/80 opacity-0 transition hover:opacity-100">
              <Pause className="inline h-3 w-3 mr-1" />
              Clique para pausar
            </div>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-col items-center justify-center gap-3 text-center">
        <Button
          asChild
          size="lg"
          className="h-12 rounded-2xl bg-primary px-8 text-base font-bold text-primary-foreground shadow-lg hover:bg-primary/90"
        >
          <Link to={signupLink}>
            Quero meu delivery com 0% de comissão
            <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
        <p className="text-xs text-muted-foreground">
          Sem fidelidade • Domínio próprio • WhatsApp integrado direto no Kanban
        </p>
      </div>
    </section>
  );
}
