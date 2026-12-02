# ADR 0312 — Anonim başlangıç yanıtı

Durum: Kabul edildi

## Bağlam

Doldurma uygulaması sürüm, alan bağlamı ve doğrulanmış tarayıcı katkılarını tek başlangıç isteğinde alır.

## Karar

`POST /api/public/v1/sessions` yönetim oturumu istemez. IP limiti 30, bağlantı limiti 600 istek/10 dakikadır. Bir bağlantı ve yayın sürümü seçilince `session.beforeStart` işlemi reddedebilir. Bootstrap yalnız kilit sürümüyle eşleşen etkin runtime bundle'larını ve mevcut temanın token'larını içerir.

`runtime.bootstrap` sunumun tema token'ları ve metinlerini değiştirebilir. Oturum kimliği, yayın sürümü, eklenti kilidi ve dolduran değerleri sunucunun sabitlediği kayıttan gelir. İki hook da oturum yazılmadan tamamlanır. PoW isteyen form P3-T04 yeteneği gelene kadar başlangıcı reddeder.

## Sonuçlar

İlk yanıt doğrulanmış bağlamı ve yeni erişim kanıtını önbelleksiz verir. Kapalı ve bilinmeyen bağlantılar ayrılır. Kaynak değişimi başka bir yayın için oturum üretmez.
