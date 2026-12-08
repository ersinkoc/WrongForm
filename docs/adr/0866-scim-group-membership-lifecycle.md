# ADR 0866 — SCIM grup üyeliğinin yaşam döngüsü

Durum: Kabul edildi

## Bağlam

Dizin istemcisi bir grubun adını ve üyelerini toplu günceller. Eski üyelik bağları yeniden eşitlemede beklenmedik biçimde açılmamalıdır.

## Karar

Kuruluş yazım işlemini kilitle. Grup adını ve üyeleri doğrula. Ekleme, çıkarma ve değiştirme aynı işlemde uygulanır. Grup veya SCIM kullanıcı kaydı kapatılırsa etkin grup bağlarını zaman damgasıyla kapat. Grubun veya kullanıcının tekrar oluşturulması kendi kimliğini geri alır. Yalnız açıkça verilen grup üyeleri yeniden açılır. Denetim kayıtları yalnız kaynak kimliği taşır.

## Sonuçlar

Gruplarda kapsam dışı veya kapanmış dizin kaydı yer almaz. Dizin grupları mevcut rol eşlemesini sonraki adımda etkiler.
