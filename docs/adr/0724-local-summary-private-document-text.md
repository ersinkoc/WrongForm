# ADR 0724 — Özetlemede doğrulanmış özel belge metni

Durum: Kabul edildi

## Bağlam

Yanıt özeti seçili metin alanlarının yanında açıkça seçilen temiz dosya alanlarının metnini kullanabilir.

## Karar

Mevcut özel kaynak özeti doğrulanarak UTF-8 düz metin ve DOCX’in görünür ana metni okunur. En çok dört desteklenen dosya ve 32 KiB toplam model girdisi kabul edilir. Belge içeriği sınıflandırılmamış yanıttır. Engelleme kipi isteği durdurur. Diğer kiplerde ana ve yedek hedef doğrulanmış yerel model olmalıdır.

## Sonuçlar

Yalnız yayımlanan alan seçimleri uygulanır. Sağlayıcı dosya adı ve depolama anahtarı almaz. Form alanlarının PII maskelemesi devam eder. Yanıt ve seçili dosya özetleri modelden önce ve sonuçta tekrar denetlenir.
