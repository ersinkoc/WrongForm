# ADR 0364 — Gönderim koruması eklenti hizmeti

Durum: Kabul edildi

## Bağlam

Korumalı yayının doldurma süresi oturumun başlangıç anından ölçülür. Yanıt kaydına geçmeden önce eklenti, honeypot ve minimum süre ayarlarını uygular.

## Karar

Birinci parti antiabuse eklentisi `antiabuse.submit` hizmetini sunar. Host yayın ayarlarını, honeypot metnini ve sunucunun ölçtüğü süreyi gönderir. Etkin honeypot `''` dışında içerik alırsa veya asgari süre henüz dolmadıysa karar sessiz rettir. İstemcinin süre alanı bu karara girdi olmaz.

Reddedilen istek normal yanıt biçimiyle HTTP 200 alır. Kalıcı yanıt, sıra numarası, dosya sahipliği veya gönderim olayı yazılmaz. Telemetri açıksa `submission.rejected_spam` sayacı yalnız adet taşır.

## Sonuçlar

Koruma aynı eklentide kalır. Doldurma arayüzü aynı onay davranışını kullanır ve veri kayıtları geçerli gönderimle sınırlıdır.
