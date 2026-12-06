# ADR 0551 — Özel PDF sayfası için yerleşim yüzeyi

Durum: Kabul edildi

## Bağlam

Kullanıcı, kaynak PDF sayfasında yerleşimi görerek çizebilmeli ve klavye ile düzenleyebilmeli.

## Karar

Etkin `pdf-overlay` eklentisinin builder girişi seçili özel PNG sayfasını ve fiziksel konumları alan bir React yüzeyi kaydeder. Konak, yerleşimleri form, kaynak ve sayfaya göre tutar. İşaretçiyi bırakmak düzenlemeyi uygular. İptal önceki geometriyi korur. Klavye taşıma ve boyutlandırmada 1 mm adım kullanır.

## Sonuçlar

Kullanıcı kaynaklar ve sayfalar arasında düzenlemeyi kaybetmeden dolaşır. Yayımlanmamış yerleşim varsa blok tasarımcısına dönüş açık onay ister.
