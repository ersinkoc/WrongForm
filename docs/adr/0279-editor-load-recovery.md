# ADR 0279 — Düzenleyici yükleme hatasından kurtarma

Durum: Kabul edildi

## Bağlam

Düzenleyici, ilk gösterimde bölünmüş bir JavaScript paketi ve tenant eklenti modülleri yükler. Paket yüklenemediğinde React görünüm ağacını kaldırıp boş sayfa bırakabiliyordu.

## Karar

Oturumu açık kullanıcının giriş ekranından dönüşü yeni belge açar. Böylece düzenleyici sunucunun hazırladığı tenant çalışma zamanı haritasını alır. Düzenleyici rotası yükleme ve gösterim hatalarını kendi kurtarma ekranında karşılar. Aynı sayfayı yeniden açma güncel dağıtım belgesini ve kaydedilmiş taslağı yükler. Form ayrıntıları erişilebilir bir dönüş sunar. API hataları mevcut kod ve yeniden deneme arayüzünü kullanır.

## Sonuçlar

Yeniden açma kullanıcı eylemiyle başlar. Yönetim kabuğu paketinin ilk indirilişi mevcut tarayıcı davranışını izler.

Belge: [Vite dinamik dosya yükleme hataları](https://vite.dev/guide/build.html#load-error-handling).
