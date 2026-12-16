# ADR 1329 — iPhone provasındaki kontrolleri yerel dokunmayla etkinleştir

Durum: Kabul edildi

## Bağlam

Gerçek iOS 16.0 Safari oturumu yayımlanmış formu açtı ve e-posta alanı tam değer denetimini geçti. SafariDriver element tıklamasını hata vermeden döndürdü. [Tarayıcı tanısı](https://github.com/ersinkoc/WrongForm/actions/runs/49841570632/artifacts/17021534057) doğrulama düğmesinin hiç dokunma, işaretçi veya tıklama olayı almadığını gösterdi. Paketlenmiş WebKit 16.0 provasında dokunma aynı pencereyi açtı.

## Karar

iPhone oturumunda iletişim adımındaki radyo seçimi ve e-posta doğrulama düğmelerini görünür alana kaydır. Hedefi tutan bir görüş alanı noktası belirle ve [WebDriver Actions](https://www.w3.org/TR/webdriver2/#actions) ile o noktaya tek parmak dokunması gönder. Hedef erişilebilir hale gelmezse prova durur. Diğer etkileşimler mevcut element komutunu kullanır.

## Sonuçlar

Mobil etkileşimi SafariDriver gönderir. Form akışı e-posta doğrulamasını, PDF yüklemesini, açık rızayı ve kalıcı yanıtı doğrulamaya devam eder.
