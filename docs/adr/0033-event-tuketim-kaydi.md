# 0033 — Event tüketim kaydı

Durum: Kabul edildi

## Bağlam

İki worker aynı event'i eşzamanlı alabilir. Handler'dan önce yapılan SELECT iki worker'a da kaydın boş olduğunu gösterebilir.

## Karar

Handler çalışmadan önce tenant kapsamındaki tüketim kaydı benzersiz anahtarla INSERT edilir. Çakışan işlem bekleyip başarılı teslimi atlar. Handler ve tüketim kaydı aynı transaction'ı kullanır. Mevcut kayıtların tenant bilgisi varsa outbox'tan tamamlanır.

## Sonuçlar

Başarısız teslim yeniden işlenebilir. Tenant rolü yalnız kendi tüketim kayıtlarına erişir. Outbox karşılığı kalmamış eski kayıtlar platform rolüyle görülebilir.
