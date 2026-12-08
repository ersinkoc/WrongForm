# ADR 0748 — Akış düzenleyicisinde kişi, rol ve durum seçimi

Durum: Kabul edildi

## Bağlam

Ham kullanıcı kimliği ve durum anahtarı yazmak akış düzenlemeyi zorlaştırır.

## Karar

Formun akış kataloğu mevcut yayındaki durumları ve kuruluş rollerini adlarıyla verir. Form kapsamında kişi araması yalnız yanıtı okuyabilen etkin üyeleri listeler. Arama adı veya kayıtlı seçimin kimliğini kabul eder ve adres döndürmez. Eklenti denetçisine seçimler isteğe bağlı aktarılır.

## Sonuçlar

Kullanıcılar görünen etiketlerden seçim yapar. Mevcut tanımlar kimlik ve anahtarları aynı biçimde saklar. Eski denetçiler ek seçimleri gerektirmez.
