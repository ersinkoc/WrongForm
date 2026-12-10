# ADR 1286 — Paketlenmiş akışları iki Edge ana sürümünde doğrula

Durum: Kabul edildi

## Bağlam

Koşucu üzerinde önceden kurulu Edge tek bir sürümü kapsar. `00 §6` Linux Edge'in son iki kararlı ana sürümünü doğrulamayı gerektirir.

## Karar

Microsoft Edge kurumsal kataloğundan Linux x64 kararlı kanalın en yeni iki ardışık ana sürümünü seç. Her ana sürümün en yeni Debian paketini indir ve boyutu ile SHA-256 özetini katalogla karşılaştır. Paketleri geçici dizinlere aç. Mevcut HTTPS paket provasını doğrudan bu çalıştırılabilir dosyalarla çalıştır.

## Sonuçlar

Her sürüm ortak ve atanmış veritabanlarında gerçek kuruluş girişini, taslağı yeniden açmayı ve Türkçe form gönderimini sınar. Rapor çalışan Edge sürümlerini ve kalıcı yanıt sayılarını kaydeder. Firefox ve Safari kapsamı ayrı doğrulanır.
