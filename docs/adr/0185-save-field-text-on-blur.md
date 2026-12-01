# 0185 — Alan metnini düzenlemeden çıkınca kaydet

Durum: Kabul edildi

## Bağlam

Alan etiketi ve yer tutucu, ayar panelinden başka bir karta geçerken elle uygulama bekliyor. Geçerli düzenlemenin doğal gezinmede korunması gerekir.

## Karar

- Etiket ve yer tutucu alanları birbirine geçerken aynı yerel düzenlemede kalır. Odak metin grubundan çıkınca değişen geçerli metinler tek taslak işleminde kaydolur.
- Uygula düğmesi ve Enter metin değişikliklerini doğrudan kaydeder. Boş etiket geçerli bir ad olarak gönderilmez.
- Sadece değiştirilen metinlerin varsayılan dil hücreleri yazılır. Diğer diller ile alan seçenekleri aynen korunur.

## Sonuçlar

Kullanıcı yazıdan çıkıp başka bir alana geçtiğinde metin kaybolmaz. İşlem formun normal taslak geçmişinde geri alınabilir.
