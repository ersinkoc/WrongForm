# ADR 0762 — Editörde akış taslağı denemesi

Durum: Kabul edildi

## Bağlam

Akış motoru, sanal saat ve bellek içi sonuçlarla bir akışı ilerletebiliyor. Tasarımcı bunu yayımlanmamış taslakta kullanabilmeli.

## Karar

Simülasyon rotası yönetilebilir forma ait gönderilen taslağı, örnek değerleri, test saatini ve isteğe bağlı aynı form yanıtını kullanır. Örnek yanıt ayrıca `submissions:read` ister. Yalnız kurulumdaki çalışma zamanı adımları simüle edilir. Üye ataması, belge, bildirim, AI ve webhook efektleri yer tutucu sonuç ve adım etiketiyle temsil edilir. Etkin çağrılar ya da kalıcı çalıştırma oluşturulmaz.

## Sonuçlar

Tasarımcı koşul akışını ve bekleme süresini yayımlamadan görebilir. Üye kararları ve dış hizmet sonuçları sanaldır.
