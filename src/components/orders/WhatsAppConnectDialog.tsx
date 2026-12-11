import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { MessageCircle, Loader2, LogOut, QrCode, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWhatsAppSession } from "@/hooks/useWhatsAppSession";
import { toast } from "sonner";

export function WhatsAppConnectDialog() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { sessionState, isConnected, connect, disconnect } = useWhatsAppSession();

  useEffect(() => {
    if (open && isConnected) {
      toast.success("WhatsApp da loja conectado!");
      const timer = window.setTimeout(() => setOpen(false), 900);
      return () => window.clearTimeout(timer);
    }
  }, [open, isConnected]);

  const handleOpenAndConnect = async (force = false) => {
    setOpen(true);
    if (isConnected) return;
    try {
      setBusy(true);
      await connect(force);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao iniciar conexão WhatsApp");
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      setBusy(true);
      await disconnect();
      toast.success("WhatsApp desconectado.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao desconectar WhatsApp");
    } finally {
      setBusy(false);
    }
  };

  const status = sessionState?.status ?? "disconnected";

  return (
    <>
      <Button
        variant={isConnected ? "outline" : "secondary"}
        onClick={() => void handleOpenAndConnect(false)}
        className={
          isConnected
            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20"
            : "border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20"
        }
      >
        <MessageCircle className="mr-2 h-4 w-4" />
        {isConnected ? "WhatsApp Conectado" : "Conectar WhatsApp"}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-emerald-500" />
              WhatsApp da Loja (Zapo)
            </DialogTitle>
            <DialogDescription>
              Escaneie o QR Code com o WhatsApp da loja para receber mensagens no Kanban e enviar atualizações automáticas aos clientes.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col items-center justify-center py-4 space-y-4">
            {status === "connected" ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <CheckCircle2 className="h-14 w-14 text-emerald-500" />
                <div>
                  <p className="font-semibold text-emerald-500">Conectado com sucesso!</p>
                  {sessionState?.phone_number && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Número: +{sessionState.phone_number}
                    </p>
                  )}
                </div>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleDisconnect}
                  disabled={busy}
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  Desconectar WhatsApp
                </Button>
              </div>
            ) : sessionState?.qr_code ? (
              <div className="flex flex-col items-center gap-3">
                <div className="rounded-xl bg-white p-4 shadow-sm">
                  <QRCodeSVG value={sessionState.qr_code} size={230} />
                </div>
                <p className="text-xs text-muted-foreground text-center">
                  Abra o WhatsApp no celular → Aparelhos conectados → Conectar aparelho.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <Loader2 className="h-10 w-10 animate-spin text-primary" />
                <p className="text-sm text-muted-foreground">
                  {busy || status === "connecting"
                    ? "Gerando QR Code de pareamento..."
                    : "Aguardando QR Code..."}
                </p>
                {sessionState?.last_error && (
                  <p className="text-xs text-destructive">{sessionState.last_error}</p>
                )}
                <Button variant="outline" size="sm" onClick={() => void handleOpenAndConnect(true)} disabled={busy}>
                  Gerar novo QR Code
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
