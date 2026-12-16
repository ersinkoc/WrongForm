# ADR 1322 — iOS veri geçişi hatasından yeni simülatörle toparlan

Durum: Kabul edildi

## Bağlam

Aynı iOS 16.0 çalışma ortamı bir koşuda gerçek Safari oturumu kurdu. StrKit düzeltmesiyle yapılan [sonraki koşuda](https://github.com/ersinkoc/WrongForm/actions/runs/49815965712/job/153485251282) CoreSimulator, `bootstatus` sıfır dönmesine rağmen terminal veri geçişi hatası verdi. Bu durumda prova henüz Safari'yi başlatmamıştı.

## Karar

ADR 1312'deki terminal veri geçişi belirtecini koru. İlk geçici aygıtta bu durum görülürse aygıtı kapatıp sil ve aynı iOS çalışma ortamıyla bir kez yeni aygıt oluştur. Diğer boot komutu hataları ve tarayıcı aşamasındaki hatalar doğrudan döner. İkinci terminal veri geçişi hatası koşuyu durdurur.

İkinci açılış yeni aygıt kimliğini alan ayrı bir Simulator örneği ister. [macOS `open` kılavuzu](https://keith.github.io/xcode-man-pages/open.1.html)

## Sonuçlar

İki açılışın çıktısı aynı CI günlüğünde görünür. SafariDriver, yalnız veri geçişini geçen aygıtta çalışır. Kabul için başarılı form akışı ve veritabanındaki yanıt gerekir.
