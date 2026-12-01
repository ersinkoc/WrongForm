# 0164 — Alan ayarlarında çoğaltma ve kaldırma

Durum: Kabul edildi

## Bağlam

Düzenleyici alan ekleme ve düzenleme sunuyor. Eklenen bir alanı çoğaltmak veya taslaktan kaldırmak için aynı ekranda bir işlem gerekiyor.

## Karar

Tek seçili öğenin ayarlarında Radix eylem menüsü sunulur. Çoğaltma, mevcut fragment kopyalama ve yerleştirme yordamıyla aynı ebeveyn altında kaynak öğenin sonrasına yeni bir alt ağaç ekler. Yeni kopya seçilir. Kaldırma, mevcut tersine çevrilebilir `node.delete` işlemiyle çalışır.

Tasarımda metin denetimlerinin dışında Ctrl/Cmd+D ve Delete kısayolları aynı işlemleri çağırır. Eylem menüsü mobil ayar dialogunda da çalışır.

## Sonuçlar

Her eylem bir taslak işlemi üretir ve düzenleme geçmişinden geri alınabilir. Kaldırma yalnızca güncel taslağın ağaç yapısını düzenler. Yayımlanmış sürümler ve yanıt verileri taslak işleminden etkilenmez.
