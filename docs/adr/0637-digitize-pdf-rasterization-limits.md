# ADR 0637 — Kağıt form PDF'lerini sınırlı çözünürlükte hazırla

Durum: Kabul edildi

## Bağlam

Kağıt form çıkarımı PDF sayfalarını modele göndermeden önce piksellere dönüştürür. Kaynak sayfa sayısı ve raster boyutu sınırlandırılmalıdır.

## Karar

Mevcut özel raster ucuna isteğe bağlı kaynak sayfa ve görüntü boyutu sınırları eklenir. Dijitalleştirme bu sınırlarla en çok 20 sayfayı 150 dpi hedefiyle ister. Uzun kenarı 2.000 pikseli geçen sayfa orantılı küçültülür. Kaynak sayfa sayısı piksel üretiminden önce doğrulanır.

## Sonuçlar

Baskı önizleme istemcileri mevcut raster davranışını kullanmaya devam eder. Dijitalleştirme aynı özel uç ve taşıma yetkisiyle çalışır.
