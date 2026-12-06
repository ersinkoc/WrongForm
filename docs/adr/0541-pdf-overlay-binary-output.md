# ADR 0541 — AcroForm ve elle yerleşimleri aynı PDF'te üret

Durum: Kabul edildi

## Bağlam

Bir kaynak PDF hem doldurulabilir alanlar hem fiziksel kutular veya doğrulama QR'ı için yerleşimler taşıyabilir.

## Karar

İşlev şablonu ve kaynak baytlarını doğrular. Kaynak sayfa sayısı ve görünür ölçüleri saklanan şablon ölçüleriyle uyuşur. Aynı basılabilir kapsam ve WFX bütçesi, önce AcroForm bağlarına sonra sırayla elle yerleşimlere uygulanır. Kaynağın görünen çizimi yeni belgeye taşınır. Noto kutucuk yerleşimi, yazı tipinin genel yüksekliği yerine glifin görünen sınırlarını ölçer. İptal edilen iş çıktı döndürmez.

## Sonuçlar

Eklenti tek bir PDF dizisi üretir. Özel görüntü, yazı tipi ve QR çözümü çağırana aittir. Kaynak baytları ve aktif PDF formu çıktı dosyasına taşınmaz.
