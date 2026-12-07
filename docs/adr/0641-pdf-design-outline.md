# ADR 0641 — PDF modelinden düzen taslağı iste

Durum: Kabul edildi

## Bağlam

Model, ayrıntılı PDF blok şemasına uysa da tekrar eden ayırıcılar ve boş sayfalar üretebildi. Tasarımcının mevcut alanları güvenilir biçimde yerleştirmesi gerekir.

## Karar

Model düz metin başlıkları, kâğıt, yön, bölümler ve alan anahtarlarından oluşan bir taslak verir. Etkin tasarım katkısı mevcut başlangıç düzenini kullanarak tam şablona dönüştürür. Geçersiz veya gizli alan anahtarlarını çıkarır. Alan gösterilmemişse başlangıç düzeninin izinli alanlarını ekler. Görünür içeriği olmayan bölüm sayfa açmaz.

## Sonuçlar

Modelin kısa girdisi ve tasarımcının tam şablonu farklı sözleşmelerdir. Kullanıcı açılan taslakta tüm mevcut blok araçlarıyla çalışabilir.
