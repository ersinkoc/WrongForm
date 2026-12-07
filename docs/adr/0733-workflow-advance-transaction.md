# ADR 0733 — Akış ilerletme işlemi

Durum: Kabul edildi

## Bağlam

Bir çalıştırma aynı girdiyi iki işçiden alabilir veya efekt kaydedilmeden süreç kesilebilir.

## Karar

Kuruluş kapsamındaki çalıştırma satırı girdiyi eklerken ve işlerken kilitlenir. Sürümlü tanım ve kaydedilmiş saf durum doğrulanır. En eski işlenmemiş girdi kendi olay zamanı ile hesaplanır. Yeni durum, veritabanı efektleri ve işlenme işareti tek işlemde kaydedilir. Ağ çağrıları bu işlem içinde çalıştırılmaz.

## Sonuçlar

Yeniden denemede aynı girdi zamanı korunur. Başarısız işlem yarım durumu görünür bırakmaz. Eşzamanlı işçiler aynı girdiyi iki kez uygulamaz.
