# ADR 0276 — Tenant AI hedefi ve istek hazırlığı

Durum: Kabul edildi

## Bağlam

Gateway bir sağlayıcı modeline akış çağrısı yapabiliyor. Tenant seçimi, konfigürasyon, sır ve istek hook'u sunucu tarafından bağlanmalı.

## Karar

Etkin tenant ayarı tam katkı adı ve modeli seçer. Sağlayıcı kaydı tenant etkinliğini doğrular. Tenant eklenti config'i ve aynı sahibin `api-key` sırrı sağlayıcıya verilir. Hook, sadece çağrının değiştirilebilir verisini alır. Dönüş doğrulanır ve çevrim içi kota ayrımından önce çıktı sınırı hazırlanır.

## Sonuçlar

Model ve sır, tarayıcı isteğinden alınmaz. Sır hook'a, kullanım makbuzuna ve istemciye taşınmaz. Hook istek içeriğini değiştirdiğinde kota hazırlanan isteği ölçer. Yedek model ve fiyat kataloğu ayrı işte bağlanır.
