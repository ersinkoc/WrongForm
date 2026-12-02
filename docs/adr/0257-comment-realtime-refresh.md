# ADR 0257 — Yorum değişikliklerinde kanaldan yenileme

Durum: Kabul edildi

## Bağlam

Formu birden çok API süreci ve editör oturumu açık tutabilir. Yorum gövdesi form okuma sınırları içinde kalır.

## Karar

Yorum yazma işlemi `wf_form` kanalına form ve yorum kimliğini işlemle birlikte bildirir. Gateway bunu revizyon bildiriminden ayırır. Bir forma katılmış soket, geçerli oturum ve mevcut form yetkisi yeniden denetlendikten sonra `comment` çerçevesi alır. Bekleyen kimlikler form başına son bildirimde birleşir.

İstemci yorum gövdesini normal API ile yükler. Tekrar katılım ve tarayıcı sekmesine dönme yorum görünümünü yeniden eşitler.

## Sonuçlar

Yorum içeriği ve yazar bilgisi PostgreSQL veya WebSocket bildiriminin gövdesine girmez. Yorum değişikliği op sayacını ilerletmez.
