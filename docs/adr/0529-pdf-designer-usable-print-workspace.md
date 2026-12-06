# ADR 0529 — PDF tasarımında çalışma alanı ve kullanılabilirlik provası

Durum: Kabul edildi

## Bağlam

Kâğıt ve kenar ayarları ilk ekranda uzun bir alan kaplıyor. Antetli bir şablonun normal tarayıcı akışında ne kadar sürede oluşturulduğunu ölçmek gerekiyor.

## Karar

Kâğıt ayarı ilk açılışta boyut ve yön özeti gösterir. Blok listesi ilk ekranda düzenlenir. Gerçek sayfa önizlemesi geniş ekranda bitişik panelde, dar ekranda aynı sayfanın aşağısında görünür. Seçimli satırlara ve sürükleme koluna ayrı odak işaretleri verilir. Tarayıcı provası form ayrıntılarından başlar, anteti ve bağlı alanı oluşturur, sürümü yayımlar ve gerçek raster sayfasını denetler.

## Sonuçlar

Prova adım sayısını ve geçen süreyi kaydeder. Kullanılabilirlik süresi on dakikayı aşarsa prova başarısız olur.
