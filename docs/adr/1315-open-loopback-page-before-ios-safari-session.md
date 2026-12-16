# ADR 1315 — Open a loopback page before the iOS Safari session

Durum: Kabul edildi

## Bağlam

iOS simülatörü, MobileSafari ve Web Inspector hazırdı. Başarısız sürücü oturumu sonrasında ekranda Safari başlangıç sayfası kaldı. Açık bir web sayfasıyla SafariDriver'ın bağlanıp bağlanmadığı henüz ölçülmedi. [Tanı](https://github.com/ersinkoc/WrongForm/actions/runs/49794337314/artifacts/16999828545)

## Karar

iOS kabul koşusunda SafariDriver başlamadan önce test sunucusunun IPv4 döngü adresindeki `/healthz` yanıtını denetle ve aynı adresi seçili simülatörde aç. Gerçek form gezinmesi, doğrulama, yükleme ve gönderim mevcut HTTPS uçtan uca provasında yapılır. Ortak tarayıcı başlatıcısının ana dal güncellemeleri iOS provasını da tetikler.

## Sonuçlar

GitHub koşusu, iOS 16.0 Safari'nin bir web sayfasını açması ve üzerinden SafariDriver oturumunun kurulması olasılığını sınar. Çıkış kanıtı formun tamamlanması ve kaydedilen yanıttır.
