# ADR 1285 — Paketlenmiş akışları iki Chrome ana sürümünde doğrula

Durum: Kabul edildi

## Bağlam

Koşucuya kurulu Chrome sürümü, `00 §6` kapsamındaki son iki sürümün yalnız birini doğrular ve kararlı kanalın güncel sürümünden geride kalabilir.

## Karar

Resmî Chrome for Testing kataloğundan kararlı kanalın sürümünü ve önceki ana sürümün son paketini çözümle. Linux x64 çalıştırılabilir dosyalarını CI geçici dizinine indir. Mevcut HTTPS paket provasını iki Chrome sürümüyle çalıştır. Rapor çalışan süreçlerin sürümlerini, veritabanı düzenlerini ve kalıcı yanıt sayılarını içerir. İki ana sürüm ardışık olmalıdır.

## Sonuçlar

Her Chrome sürümü ortak ve atanmış veritabanlarında gerçek kuruluş girişini, taslağı yeniden açmayı ve Türkçe form gönderimini sınar. Edge, Playwright Firefox ve WebKit mevcut koşularında ölçülür. Yerel Safari, iOS Safari ve diğer tarayıcıların önceki sürümleri için ayrı kanıt gerekir.
