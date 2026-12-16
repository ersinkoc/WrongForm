# ADR 1314 — Capture iOS Simulator state when SafariDriver cannot connect

Durum: Kabul edildi

## Bağlam

iOS 16.0 simülatörü veri geçişini bitirdi ve MobileSafari bir süreç kimliği verdi. Sonraki SafariDriver oturum isteği, uzak Safari uygulamasını beklerken zaman aşımına uğradı. Sürücü günlüğü simülatör ekranını veya ilgili süreçlerin durumunu içermedi.

## Karar

Safari oturumu açılmadan `POST /session` başarısız olursa, koşu kendi geçici simülatörünü kapatmadan ekran görüntüsü ve Safari ile Web Inspector süreçlerinin listesini alır. GitHub bu dosyaları sürücü tanılarıyla birlikte yedi gün saklar. Tanı komutları başarısız olursa özgün test çıkış kodu korunur.

## Sonuçlar

Ekran görüntüsü ilk bağlantı sırasında olası sistem ekranlarını gösterir. Süreç listesi Safari ve Web Inspector kayıtlarını gösterir. Kabul ölçütü başarılı katılımcı akışı ve saklanan yanıttır.
