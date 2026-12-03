# ADR 0358 — İmza ve çizimde tarama sonucu

Durum: Kabul edildi

## Bağlam

İmza ve çizim birer tekil dosya referansı taşır. Bayt aktarımının bitişi ile tarama sonucu farklı zamanlarda gelir.

## Karar

Oturuma bağlı tus yanıtı, gerçekten tarama bekleyen dosya için `X-WF-File-Scan: pending` verir. İmza ve çizim istemcileri bu başlık geldiğinde eski form değerini tutar ve aynı kaynağa yetkili `HEAD` istekleri gönderir. Diyalog tarama durumunu duyurur. Sonuç kabul edilirse yeni referans birlikte kaydedilir. Ret, önceki değeri korur ve yeniden denemeye izin verir.

Toplam bekleme 45 saniyedir. Bağlantı kesilirse aynı mevcut aktarım adresinden devam edilir. Tamamlanmış dosyanın istemci beklemesi durdurulduğunda kalıcı kopyası erişim politikasına tabi kalır.

## Sonuçlar

Büyük dosya ve tarama sırasında her adım kullanıcıya görünür. İmza ve çizim değeri temiz sonuçla değişir.
