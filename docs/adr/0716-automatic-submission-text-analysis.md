# ADR 0716 — Otomatik yanıt metni analizi

Durum: Kabul edildi

## Bağlam

Manuel yanıt analizi yetkili kullanıcının anlık önizlemesi için çalışır. Yayında otomatik analiz seçilirse sistem yeni yanıtın arka plan işini planlamalıdır.

## Karar

`submission.created` tüketicisi, etkin kuruluşun özgün form yayınına bakarak yalnız açık özet veya sınıflandırma için iş oluşturur. İş yalnız kuruluş, yanıt ve olay kimlikleri, analiz türü ve revizyon taşır. İşçi özgün yayını, etkin alan tiplerini ve revizyonu modelden önce ve kayıt sırasında denetler. Model çağrısında mevcut kota ve zorunlu gizlilik denetimi uygulanır.

## Sonuçlar

Olay ve analiz türünden türetilen kayıt kimliği yinelenen sonucu önler. Sonuç incelenen yanıt revizyonuyla saklanır. Önceden revizyonu bilinmeyen kayıtlar korunur. Model adı ve deneme kimliği tamamlanmış model makbuzundan alınır. Bayat, silinmiş veya anonimleştirilmiş yanıta sonuç yazılmaz. Bu dilim sınıflandırmayı etiket olarak uygulamaz.
