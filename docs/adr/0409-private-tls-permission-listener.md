# ADR 0409 — Özel TLS izin dinleyicisi

Durum: Kabul edildi

## Bağlam

Ters vekil yeni sertifika almadan önce tenant alan adının etkinliğini ve sahiplik doğrulamasını denetler. Yönetim ve runtime dinleyicileri bu bilgiyi özel sorgu olarak açmaz.

## Karar

Kurulum, varsayılanı kapalı ayrı HTTP dinleyicisini `WRONGFORM_DOMAIN_TLS_PORT` ile etkinleştirebilir. `WRONGFORM_DOMAIN_TLS_HOST` varsayılan olarak `127.0.0.1` kullanır. Dinleyici yalnız `GET /api/internal/tls/allowed?domain=<hostname>` yolunu, doğrudan loopback veya özel ağ bağlantısında işler. Dağıtım bu portu dışarı yayımlamaz. Caddy'nin [on-demand TLS](https://caddyserver.com/docs/caddyfile/options#on_demand_tls) izin sorgusu ana uygulama dışındaki porta gider.

İzin için normalleştirilmiş hostname'e tek indeksli sorgu yapılır. Kaydın doğrulanmış ve arşivlenmemiş, tenant'ın etkin olması gerekir. Sorgu DNS veya dış HTTP bağlantısı yapmaz ve TLS durumunu değiştirmez.

## Sonuçlar

Doğrulamadan sonra sertifika verilmesine izin verilir. Sertifikanın düzenlenme durumu, TLS izin sorgusunun başarılı olmasından ayrı kalır.
