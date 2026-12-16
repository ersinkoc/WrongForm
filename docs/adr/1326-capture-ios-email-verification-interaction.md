# ADR 1326 — iPhone e-posta doğrulama düğmesinin etkileşimini kaydet

Durum: Kabul edildi

## Bağlam

[GitHub koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/49827217716/job/153525309376) sertifika kuruldu, gerçek iOS 16.0 Safari oturumu yayımlanmış formu açtı ve iletişim alanları dolduruldu. WebDriver düğme komutundan sonra doğrulama penceresini bulamadı. Mevcut tanı yalnız ilk alan açılış hatasını kapsıyordu.

## Karar

iPhone provasının e-posta doğrulama düğmesi için sınırlı dokunma, işaretçi ve tıklama olaylarını gözle. Pencere bulunamazsa aynı Safari oturumunun mevcut tanı dosyasına olay türlerini, olayın düğmeye ulaşıp ulaşmadığını ve pencere durumunu ekle. Alan değerleri, oturum bilgileri ve istek verileri özete girmez.

## Sonuçlar

Tanı, düğmenin giriş almaması, açılıp hemen kapanması ve pencerenin görünür olmaması durumlarını ayırır. Form provası aynı etkileşim ve kabul ölçütleriyle çalışır.
