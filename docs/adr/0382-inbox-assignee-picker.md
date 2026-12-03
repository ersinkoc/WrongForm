# ADR 0382 — Yanıt ataması için üye seçimi

Durum: Kabul edildi

## Bağlam

Yanıt düzenleyen çalışma alanı üyelerinin üye yönetimi yetkisi bulunmayabilir. Toplu atamada ekip üyesi adıyla seçilebilmelidir.

## Karar

Formun çalışma alanında `submissions:edit` sahibi kullanıcıya etkin yanıt okuyucularının kimliği ve görüntülenen adı sunulur. Arama ada göre yapılır ve sonuçlar sayfalanır. Atama ve seçici formun çalışma alanındaki doğrudan veya devralınmış okuma yetkisini aynı sorguyla doğrular.

## Sonuçlar

İstemci, atama sırasında güncel uygunluğu sunucudan öğrenir. Üye seçicinin API sözleşmesi iki alanla sınırlıdır.
