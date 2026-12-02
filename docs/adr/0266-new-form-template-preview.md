# ADR 0266 — Yeni form diyaloğunda şablon önizlemesi

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Galeriden seçen kullanıcı bir şablonun sayfalarını görüp kullandığı ad ve çalışma alanıyla taslak oluşturmadan önce inceleyebilmelidir.

## Karar

Yeni form diyaloğu boş form ve JSON yanında galeri kaynağı sunar. Bu kaynak seçildiğinde şablonlar oturum dilinde yüklenir ve ada veya kategoriye göre süzülür. Seçim şablonun adını önerir ve gerçek şemayı salt okunur form önizlemesine bağlar. Galeri ile sürüm geçmişi FormView bileşimini paylaşır.

Önizleme etkin tenant runtime modüllerini `/admin/forms` belge import map'inden doğrulanmış aynı origin yollarıyla yükler. Yeni taslak seçilen `templateId` ile mevcut idempotent oluşturma yoluna gider.

## Sonuçlar

Kullanıcı sayfaları ve alanları taslak oluşturmadan görebilir. Önizleme başarısız olduğunda hata gösterilir. Boş, JSON ve çoğaltma yollarının mevcut davranışı sürer.
