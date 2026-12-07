# ADR 0578 — AI özellikleri için kuruluş modeli seç

Durum: Kabul edildi

## Bağlam

Bir kuruluş, form düzenleme ve belge işleme gibi farklı AI görevlerini ayrı sağlayıcı ve modellerle çalıştırabilmeli. Mevcut istemcilerin varsayılan model tercihleri de çalışmaya devam etmeli.

## Karar

Mevcut ayar seçimi isteğe bağlı `perFeature` haritasını alır. Anahtarlar SDK’nın tanıdığı AI özellikleridir. Her kayıt, kayıt sırasında etkinliği denetlenen bir sağlayıcı ve model taşır. İlk hedef, istenen özelliğin kaydı veya kuruluşun varsayılan kaydıdır. Önceki aynı sağlayıcı yedek modeli yalnız varsayılan sağlayıcıda kullanılan hedefler için geçerlidir.

İstemci yalnız varsayılan seçimi gönderirse önceki özellik kayıtları korunur. Boş harita kayıtları kaldırır. Bağlantı denetimi isteğe bağlı özellik parametresiyle üretimde seçilecek hedefin kataloğunu okur.

## Sonuçlar

Özel sağlayıcısı kapatılmış bir özelliğin seçimi hata döndürür. Etkin özellikler ve varsayılan model aynı yetki ve sır sınırlarıyla çalışır.
