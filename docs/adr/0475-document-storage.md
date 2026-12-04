# ADR 0475 — Belge ve şablon sürümlerini kuruluş kapsamında sakla

Durum: Kabul edildi

## Bağlam

Belge güncel bir şablondan üretilebilir. Sonraki düzenlemeler hazırlanmış belgenin kaydettiği sürümü değiştirmemelidir. Yanıt saklama işiyle belge ekleme yarışı aynı veritabanında çözülmelidir.

## Karar

Şablon, pozitif bir etkin sürüm numarası tutar. Ertelenen yabancı anahtar, şablon ve ilk sürümün aynı işlemde yazılmasına izin verir ve işlem sonunda etkin sürümün varlığını doğrular. Sürümler kuruluş, şablon ve numarayla tekildir. Belge aynı kuruluşun yanıtı, şablon sürümü ve özel dosyasını işaret eder. Belge başına tek dosya ve küresel tekil, 10 karakterlik Crockford doğrulama kodu vardır.

Belge eklenirken yanıt ve dosya kilitlenir. Yanıt silinmemiş olmalı ve dosya belge kimliğine ait, erişilebilir özel PDF olarak kayıtlı olmalıdır. Belgenin dosya özeti dosyanın özetiyle eşleşir. Üç tabloda zorunlu kuruluş RLS'si uygulanır. Uygulama rolü sürümleri ve kaynak bağlantılarını değiştiremez. Şablon adı ve etkin sürüm ile belgenin iptal zamanı güncellenebilir.

## Sonuçlar

Depolama alt görevi Chromium hizmetinden bağımsızdır. Yanıt saklama provası gerçek belge tablolarıyla çalışır. Belge üretimi, dosya erişimi ve herkese açık doğrulama sonraki görevlerdir.
