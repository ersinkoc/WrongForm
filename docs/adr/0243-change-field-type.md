# 0243 — Alanın tipini değiştir

Durum: Kabul edildi

## Bağlam

Bir soru yanlış alan tipiyle eklendiğinde etiketi, konumu ve veri anahtarını yeniden oluşturmak gerekmeden tipi değiştirilmelidir.

## Karar

- Genel ayarda etkin cevap tipi aranıp seçilebilir. Eklenti sürüm yükseltmesi varsa `migrateProps` kullanılır. Diğer değişimlerde yeni varsayılanlardan başlanır ve şemaya uyan ortak seçenekler taşınır.
- Eski tip sürümünün göçü etkin sürüm şemasına uyuyorsa taslak kayıt ve geçmiş işlemleri eski prop'ları da doğrulayabilir. Palet yeni tip sürümünü gösterir.
- `node.changeType` kimlik, etiket, veri anahtarı ve yerleşimle uyumlu kuralları korur. Hesaplanan tip seçilince varsa mevcut formül korunur ve gerekirse başlangıç formülü eklenir. Hesaplanan tip bırakılırsa alanın hesaplaması kaldırılır.
- Plan yeni bir motor hatası oluşturursa kayda uygulanmaz. Geçerli değişiklik ve formül farkı tek geçmiş adımında saklanır.

## Sonuçlar

Yeni alan tipi ve taşınan seçenekler önizlemede hemen kullanılabilir ve düzenleme geri alınabilir.
