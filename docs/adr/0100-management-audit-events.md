# 0100 — Yönetim olaylarından denetim kaydı

Durum: Kabul edildi

## Bağlam

Tenant yönetim olayları outbox'a yazılır. Denetim kaydı tenant eklenti tercihlerinden etkilenmemeli ve tekrar teslimde çoğalmamalı.

## Karar

Onaylı çekirdek eklenti, `audit:capture` ile yalnız çekirdek kataloğundaki olaylar için tenant etkinliğinden bağımsız tüketici kaydeder. Kernel, olay üstverisini kaynak kimliğiyle birlikte tüketimin transaction'ında append-only tabloya yazar. Ham olay yükü, IP ve sırlar denetim satırına girmez. Kaynak olay kimliği tekildir. Başlangıç dağıtımı audit paketini varsayılan kilitli çekirdek kuruluma dahil eder.

## Sonuçlar

Tenant devre dışı olsa bile yönetim olayı kaydedilir. Tenant okuma ucu yalnız kendi RLS kapsamından, azalan `seq` ve doğrulanmış süzgeçlerle döner. Kimlik işlemlerinin doğrudan platform yazımı sürer.
