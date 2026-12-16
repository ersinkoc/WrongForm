# ADR 1317 — Project verified contacts before replaying PDF rules

Durum: Kabul edildi

## Bağlam

Hassas e-posta alanıyla doğrulanan başvurunun PDF işi, katılımcı oturumundaki şifreli doğrulama kaydını düz metin olarak ayrıştırırken durdu. Standart saklama biçimi düz metin ve şifreli kayıtları birlikte destekliyor.

## Karar

PDF baskı modeli, oturumu ortak saklama şemasıyla okur. Baskı kurallarına ortak açık değer projeksiyonunu verir. Mevcut açık doğrulama değerleri kullanılır. Şifreli kanallar motor bağlamında `null` olarak değerlendirilir.

## Sonuçlar

Doğrulama kaydı şifreli olan yanıt PDF üretimini durdurmaz. Baskı modeli anahtar okumaz ve şifreli doğrulama verisini belgeye eklemez.
