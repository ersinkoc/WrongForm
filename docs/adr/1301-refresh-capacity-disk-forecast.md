# ADR 1301 — Kapasite provasının disk tahminini yenile

Durum: Kabul edildi

## Bağlam

İlk 500 bin yanıt yalnız ölçüm yapılan formdan gelir. Yerel tam provada ilk örnek yaklaşık 1.811 bayt/yanıt gösterirken 12 milyon düzeyindeki örnek yaklaşık 2.013 bayt/yanıt gösterdi. Erken tahmin, diğer kuruluşların tablo ve indeks büyümesini eksik öngörebilir.

## Karar

İlk 500 bin yanıt tahminini koru. İkinci milyondan itibaren her milyon eşiğinde gerçek veritabanı büyümesiyle kalan hacmi tekrar hesapla. Başlangıç ve batch öncesi alan denetimleri ile tahmin aynı disk rezervini kullanır. Rezerv varsayılan 8 GiB'dır ve operatör daha yüksek bir tam sayı seçebilir.

## Sonuçlar

Çok kuruluşlu örnek yetersiz alanı daha erken bildirir. Prova kendi geçici veritabanını mevcut yordamla kapatır. Tam hacim ve gecikme kabul kriterleri geçerlidir.
