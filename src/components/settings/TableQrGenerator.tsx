import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { Printer, QrCode, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function TableQrGenerator() {
  const { user } = useAuth();
  const tenantId = user?.tenantId;
  const [startTable, setStartTable] = useState(1);
  const [endTable, setEndTable] = useState(10);

  const { data: tenantInfo } = useQuery({
    queryKey: ["table-qr-tenant", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const [tenantRes, domainRes] = await Promise.all([
        supabase.from("tenants").select("name, slug").eq("id", tenantId!).maybeSingle(),
        supabase
          .from("tenant_domains")
          .select("domain, status")
          .eq("tenant_id", tenantId!)
          .eq("status", "active")
          .limit(1)
          .maybeSingle(),
      ]);
      return {
        name: tenantRes.data?.name || user?.tenantName || "Minha Loja",
        slug: tenantRes.data?.slug || "",
        customDomain: domainRes.data?.domain || null,
      };
    },
  });

  const baseUrl = useMemo(() => {
    if (tenantInfo?.customDomain) {
      return `https://${tenantInfo.customDomain}`;
    }
    if (tenantInfo?.slug) {
      return `${window.location.origin}/r/${tenantInfo.slug}`;
    }
    return window.location.origin;
  }, [tenantInfo]);

  const tables = useMemo(() => {
    const min = Math.max(1, Math.min(startTable, 200));
    const max = Math.max(min, Math.min(endTable, min + 59));
    return Array.from({ length: max - min + 1 }, (_, i) => min + i);
  }, [startTable, endTable]);

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      <Card className="border-border/60 bg-card/80 print:hidden">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-primary" />
            QR Code para Mesas (Salão)
          </CardTitle>
          <CardDescription>
            Imprima os QR Codes e cole nas mesas. Quando o cliente apontar a câmera, o cardápio abre já selecionado no modo <strong>Mesa</strong> com o número preenchido automaticamente.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5 w-32">
              <Label htmlFor="start-table">Mesa inicial</Label>
              <Input
                id="start-table"
                type="number"
                min={1}
                max={200}
                value={startTable}
                onChange={(e) => setStartTable(Number(e.target.value) || 1)}
              />
            </div>
            <div className="space-y-1.5 w-32">
              <Label htmlFor="end-table">Mesa final</Label>
              <Input
                id="end-table"
                type="number"
                min={1}
                max={200}
                value={endTable}
                onChange={(e) => setEndTable(Number(e.target.value) || 1)}
              />
            </div>
            <Button onClick={handlePrint} className="ml-auto">
              <Printer className="mr-2 h-4 w-4" />
              Imprimir QR Codes
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            Link base utilizado:{" "}
            <a
              href={`${baseUrl}?mesa=${tables[0] ?? 1}`}
              target="_blank"
              rel="noreferrer"
              className="underline inline-flex items-center gap-1 text-primary"
            >
              {baseUrl}?mesa=1
              <ExternalLink className="h-3 w-3" />
            </a>
          </p>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 print:grid-cols-3 print:gap-3">
        {tables.map((num) => {
          const tableUrl = `${baseUrl}?mesa=${num}`;
          return (
            <Card
              key={num}
              className="flex flex-col items-center justify-center p-5 text-center border-border/80 bg-card print:break-inside-avoid print:border-zinc-300 print:bg-white print:text-black"
            >
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground print:text-zinc-600">
                {tenantInfo?.name || "Cardápio Digital"}
              </span>
              <h3 className="mt-1 text-xl font-bold">Mesa {num}</h3>
              <div className="my-3 rounded-xl bg-white p-3 shadow-sm border">
                <QRCodeSVG value={tableUrl} size={140} />
              </div>
              <p className="text-xs text-muted-foreground print:text-zinc-700">
                Aponte a câmera do celular para fazer seu pedido
              </p>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
