# ADR 1328 — SafariDriver oturum oluşturmadan bağlantı hatası verirse yeniden bağlan

Durum: Kabul edildi

## Bağlam

[iOS 16.0 koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/49833694602/job/153548241064) açılış, sertifika ve başlangıç sayfası adımları geçti. SafariDriver, `RWIApplication` beklerken zaman aşımına uğradı ve W3C yanıtında açıkça `session not created` verdi.

## Karar

İlk iPhone oturum isteğinde bu kod ve aynı bağlantı hatası birlikte görülürse aynı aygıta bir kez daha oturum isteği gönder. İlk hatanın sınıfını günlüğe kaydet. Diğer WebDriver yanıtları ve yanıtı alınamayan ağ hataları özgün akışta döner.

## Sonuçlar

Yalnız oturum oluşturulmadığı doğrulanmış istek yeniden denenir. Açılmış bir oturumda yapılan form işlemleri tekrarlanmaz. Kabul için formun tamamlanması ve bir yanıtın kaydedilmesi gerekir.
