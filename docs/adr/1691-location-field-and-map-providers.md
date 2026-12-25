# ADR 1691: Konum alanı ve harita sağlayıcısı

Durum: Kabul edildi

## Bağlam

Saha ve başvuru formları haritadan nokta seçimi ister (issue #7). Haritayı ve yer aramasını dış bir hizmet verir. Proje sahibi OpenStreetMap uyumlu, adresi değiştirilebilir bir sağlayıcıyı seçti.

## Karar

- `core-fields/location` enlem, boylam ve isteğe bağlı doğruluğu saklar. Adres metni ayrı bir alandır.
- Koordinat girişi her zaman görünür. Sağlayıcı yoksa veya hizmet yanıt vermezse alan çalışmaya devam eder.
- `mapProviders` katkısı yalnız adres üretir ve yanıtı okur. İstekleri sunucu yapar: yalnız açılışta belirlenen HTTPS adreslerine, genel IP'ye ve yönlendirme izlemeden.
- Kurulum `maps` ayarıyla bir sağlayıcı seçer. Varsayılan bir dış hizmet yoktur. `map-osm` karo ve Nominatim adresini ayardan alır.
- Karolar bellekte 7 gün, arama yanıtları 1 gün tutulur. Arama yalnız katılımcı isteyince yapılır, istekler arasında en az bir saniye bırakılır.
- Haritayı yalnız haritalı bir alan içeren yayının oturumu kullanabilir. Oturum ve IP başına istek sınırı vardır. Koordinat ve arama metni loglanmaz.
- `approximate` seçiliyse nokta istemcide ve sunucuda yaklaşık 1 km² sabit bir karenin merkezine çevrilir. Rastgele kaydırma, tekrarlanan yanıtlardan gerçek noktayı sızdırabileceği için kullanılmaz.
- Harita tek bir canvas üzerine kendi kodumuzla çizilir, yeni bağımlılık eklenmez.

## Sonuçlar

- Harita hizmeti aranan metni ve bakılan bölgeyi görür, katılımcının IP adresini görmez.
- Önbellek ve arama aralığı süreç başınadır. Özel ağdaki harita sunucusu desteklenmez.
- Yanıt düzenlemede harita yoktur, koordinat girişi vardır.
