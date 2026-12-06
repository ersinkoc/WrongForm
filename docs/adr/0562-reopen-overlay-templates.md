# ADR 0562 — Yayımlanmış PDF yerleşimlerini tekrar açma

Durum: Kabul edildi

## Bağlam

Yayımlanmış bir PDF şablonu bağlantıyla yeniden açılabilmeli ve son sürümden düzenlenebilmeli.

## Karar

Tasarımcı, aynı formun aktif yerleşim şablonlarını mevcut katalogdan seçtirir. Şablon kimliği doğrudan bağlantıya eklenir. Etkin eklenti saklanan belge tanımını doğrular ve özel kaynak kimliği, fiziksel yerleşimler, yazı tipi ve Acrobat bağlarını düzenlenebilir taslağa dönüştürür. Saklanan karakter aralığı sabit fiziksel ölçü olarak açılır. Yeni taslağa veya başka bir şablona geçmek kaydedilmemiş düzenleme varsa açık onay gerektirir.

## Sonuçlar

Yenileme son yayımlanmış sürümü ve ETag'i geri yükler. Yeni taslak aynı kaynaktan ayrı bir şablon üretebilir. Kayıtlı kaynak ve son sürüm doğrulanamadığında hata gösterilir.
