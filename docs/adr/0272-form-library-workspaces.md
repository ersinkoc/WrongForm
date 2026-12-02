# ADR 0272 — Form kütüphanesinde çalışma alanı filtresi

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Form listesi bir çalışma alanına göre daraltılabiliyor. Okuyucuların yetkili alanları keşfetmesi gerekiyor.

## Karar

Forms API okunabilir etkin çalışma alanlarını kimlik sırasıyla sayfalar. Üst konum yalnız aynı kapsamda okunabiliyorsa eklenir. Yönetim form kütüphanesi masaüstünde ağaç, dar görünümde konum seçimi gösterir. Seçim, metin ve durum filtreleriyle birlikte çalışır.

## Sonuçlar

Yetkisiz ebeveynin adı ve kimliği görünmez. Çalışma alanı filtresi standard form sorgusunu ve sayfalamayı kullanır. Form oluşturma halen hedefte `forms:create` denetimi yapar.
